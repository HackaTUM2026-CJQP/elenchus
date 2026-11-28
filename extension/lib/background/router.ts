/**
 * The background script's message router: checks each message from a
 * content script or the popup, calls the backend and answers with the
 * `{ ok, data } | { ok: false, error, status }` envelope.
 *
 * Every request body is rebuilt here from known fields only, so nothing a
 * page might add (playlist URLs, cookies, session data) can reach the
 * backend. Attempts are dropped here when "Share anonymous stats" is off.
 */
import type {
  ChatMessage,
  ExplainRequest,
  IngestRequest,
  Silence,
  TimeWindow,
  WeakSpotRequest,
} from "@/lib/api-types";
import { backend, BackendError } from "@/lib/background/backend-client";
import { getDedupKey } from "@/lib/identity";
import {
  describeError,
  failure,
  isBackgroundMessage,
  isRecord,
  respondWith,
  type AttemptPayload,
  type BackgroundMessageType,
  type BackgroundResponses,
  type MessageResult,
} from "@/lib/messaging";
import { getSettings } from "@/lib/settings";
import { isStreamId } from "@/lib/tum-live";

/** A message whose fields don't have the expected shape. */
class InvalidMessageError extends Error {}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_RECORDING_SEC = 86_400;

function invalid(field: string, expected: string): never {
  throw new InvalidMessageError(
    `Invalid message: ${field} must be ${expected}.`,
  );
}

function streamId(value: unknown): number {
  return isStreamId(value) ? value : invalid("tum_stream_id", "a stream ID");
}

function questionId(value: unknown): string {
  return typeof value === "string" && UUID_PATTERN.test(value)
    ? value
    : invalid("question_id", "a UUID");
}

function seconds(value: unknown, field: string): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_RECORDING_SEC
    ? value
    : invalid(field, "a number of seconds");
}

function optionalList<T>(
  value: unknown,
  field: string,
  item: (entry: unknown, index: number) => T,
): T[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return Array.isArray(value) ? value.map(item) : invalid(field, "a list");
}

/** Only the slug, the stream ID and plausible hints; bad hints are dropped
 * because the backend resolves the recording itself anyway. */
function ingestBody(message: Record<string, unknown>): IngestRequest {
  const course_slug =
    typeof message.course_slug === "string" &&
    SLUG_PATTERN.test(message.course_slug)
      ? message.course_slug
      : invalid("course_slug", "a TUM Live course slug");
  const body: IngestRequest = {
    course_slug,
    tum_stream_id: streamId(message.tum_stream_id),
  };
  if (typeof message.title === "string" && message.title.trim()) {
    body.title = message.title.trim().slice(0, 300);
  }
  const duration = message.duration_sec;
  if (
    typeof duration === "number" &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration <= MAX_RECORDING_SEC
  ) {
    body.duration_sec = duration;
  }
  if (Array.isArray(message.silences)) {
    body.silences = message.silences
      .filter(
        (entry): entry is Silence =>
          isRecord(entry) &&
          typeof entry.start === "number" &&
          typeof entry.end === "number" &&
          Number.isFinite(entry.start) &&
          Number.isFinite(entry.end) &&
          entry.start >= 0 &&
          entry.end >= entry.start,
      )
      .slice(0, 1000)
      .map(({ start, end }) => ({ start, end }));
  }
  return body;
}

function attemptPayload(value: unknown): AttemptPayload {
  if (!isRecord(value)) {
    invalid("attempt", "an object");
  }
  const skipped = value.skipped === true;
  const selected = value.selected_option_index;
  const validIndex =
    typeof selected === "number" &&
    Number.isInteger(selected) &&
    selected >= 0 &&
    selected <= 3;
  if (
    !validIndex &&
    !(skipped && (selected === null || selected === undefined))
  ) {
    invalid(
      "attempt.selected_option_index",
      "0, 1, 2 or 3 (or null when skipped)",
    );
  }
  if (typeof value.is_correct !== "boolean") {
    invalid("attempt.is_correct", "true or false");
  }
  return {
    selected_option_index: skipped || !validIndex ? null : selected,
    is_correct: !skipped && value.is_correct,
    rewatched_before_answer: value.rewatched_before_answer === true,
    skipped,
  };
}

function weakSpotBody(value: unknown): WeakSpotRequest {
  if (!isRecord(value)) {
    invalid("request", "an object");
  }
  const body: WeakSpotRequest = {};
  const questionIds = optionalList(value.question_ids, "question_ids", (id) =>
    questionId(id),
  );
  if (questionIds) {
    body.question_ids = questionIds;
  }
  const windows = optionalList(
    value.time_windows,
    "time_windows",
    (entry, index): TimeWindow => {
      if (!isRecord(entry)) {
        invalid(`time_windows[${index}]`, "an object");
      }
      return {
        start_sec: seconds(entry.start_sec, `time_windows[${index}].start_sec`),
        end_sec: seconds(entry.end_sec, `time_windows[${index}].end_sec`),
      };
    },
  );
  if (windows) {
    body.time_windows = windows;
  }
  const topics = optionalList(value.topic_tags, "topic_tags", (tag, index) =>
    typeof tag === "string" ? tag : invalid(`topic_tags[${index}]`, "text"),
  );
  if (topics) {
    body.topic_tags = topics;
  }
  if (value.count !== undefined) {
    const count = value.count;
    body.count =
      typeof count === "number" &&
      Number.isInteger(count) &&
      count >= 1 &&
      count <= 5
        ? count
        : invalid("count", "a whole number from 1 to 5");
  }
  return body;
}

function explainBody(value: unknown): ExplainRequest {
  if (!isRecord(value)) {
    invalid("request", "an object");
  }
  const messages =
    optionalList(value.messages, "messages", (entry, index): ChatMessage => {
      if (
        !isRecord(entry) ||
        (entry.role !== "user" && entry.role !== "assistant") ||
        typeof entry.content !== "string"
      ) {
        invalid(`messages[${index}]`, "a chat message");
      }
      return { role: entry.role, content: entry.content };
    }) ?? [];
  const frame = value.frame_image_base64;
  if (frame !== undefined && frame !== null && typeof frame !== "string") {
    invalid("frame_image_base64", "a base64 image");
  }
  return {
    current_time_sec: seconds(value.current_time_sec, "current_time_sec"),
    messages,
    frame_image_base64: frame ?? null,
  };
}

type Handlers = {
  [K in BackgroundMessageType]: (
    message: Record<string, unknown>,
  ) => Promise<BackgroundResponses[K]>;
};

const handlers: Handlers = {
  ingest: (message) => backend.ingestLecture(ingestBody(message)),

  getQuizData: (message) =>
    backend.getQuizData(streamId(message.tum_stream_id)),

  submitAttempt: async (message) => {
    const question = questionId(message.question_id);
    const attempt = attemptPayload(message.attempt);
    const { shareAnonymousStats } = await getSettings();
    if (!shareAnonymousStats) {
      return { recorded: false };
    }
    return backend.submitAttempt(question, {
      dedup_key: await getDedupKey(question),
      ...attempt,
    });
  },

  rephraseQuestion: (message) =>
    backend.rephraseQuestion(questionId(message.question_id), {
      force_new: message.force_new === true,
    }),

  generateWeakSpotQuestions: (message) =>
    backend.generateWeakSpotQuestions(
      streamId(message.tum_stream_id),
      weakSpotBody(message.request),
    ),

  explainPause: (message) =>
    backend.explainLecture(
      streamId(message.tum_stream_id),
      explainBody(message.request),
    ),
};

/** Handles one message and never throws. */
export async function handleBackgroundMessage(
  message: unknown,
): Promise<MessageResult<unknown>> {
  if (!isBackgroundMessage(message)) {
    return failure("Unknown message.");
  }
  try {
    return { ok: true, data: await handlers[message.type](message) };
  } catch (error) {
    if (error instanceof BackendError) {
      return failure(error.message, error.status);
    }
    if (!(error instanceof InvalidMessageError)) {
      console.error(`Background message "${message.type}" failed:`, error);
    }
    return failure(describeError(error));
  }
}

/** Starts answering background messages from this extension's own content
 * scripts and pages. Call it synchronously when the background starts. */
export function registerMessageRouter(): void {
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isBackgroundMessage(message) || sender.id !== browser.runtime.id) {
      return undefined;
    }
    return respondWith(sendResponse, () => handleBackgroundMessage(message));
  });
}
