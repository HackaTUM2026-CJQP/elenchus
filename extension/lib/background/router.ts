/**
 * The background script's message router: checks each message from a
 * content script or the popup, calls the backend through the generated SDK
 * and answers with the `{ ok, data } | { ok: false, error, status }`
 * envelope.
 *
 * Every request body is rebuilt here from known fields only, so nothing a
 * page might add (cookies, session data, download links, the viewer's
 * account details) can reach the backend. The one link that does is each
 * view's signed HLS playlist URL, sent with "ingest" so the backend can
 * download a recording that needs a login: only https playlists on TUM
 * Live's hosts pass, and the backend uses them only in memory while it
 * processes the lecture. They are never logged or kept in storage, here or
 * anywhere else in the extension. Attempts are dropped here when "Share
 * anonymous stats" is off.
 */
import type {
  ChatMessageIn,
  ExplainRequest,
  FeedbackCreate,
  IngestRequest,
  PlaylistUrls,
  Silence,
  TimeWindow,
  WeakSpotRequest,
} from "@/lib/api-client";
import {
  AI_TIMEOUT_MS,
  api,
  BackendError,
  callBackend,
  DEFAULT_TIMEOUT_MS,
  INGEST_TIMEOUT_MS,
} from "@/lib/background/backend-client";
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
  type FeedbackPayload,
  type MessageResult,
} from "@/lib/messaging";
import { getSettings } from "@/lib/settings";
import { isStreamId, isTumLivePlaylistUrl } from "@/lib/tum-live";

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

/** The views whose playlist the backend may download, by their key in the
 * ingest request. */
const PLAYLIST_VIEWS = ["combined", "presentation", "camera"] as const;

/** Each view's playlist URL when it is a TUM Live HLS playlist; anything
 * else is dropped (the backend then resolves public recordings itself). */
function playlistUrls(value: unknown): PlaylistUrls | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const urls: PlaylistUrls = {};
  for (const view of PLAYLIST_VIEWS) {
    const url = value[view];
    if (isTumLivePlaylistUrl(url)) {
      urls[view] = url;
    }
  }
  return Object.keys(urls).length > 0 ? urls : undefined;
}

/** Only the slug, the stream ID, plausible hints and TUM Live playlist URLs;
 * bad hints are dropped because the backend resolves the recording itself
 * anyway. */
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
  const playlists = playlistUrls(message.playlist_urls);
  if (playlists) {
    body.playlist_urls = playlists;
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

const FEEDBACK_REASONS = new Set<NonNullable<FeedbackCreate["reason"]>>([
  "unclear_wording",
  "wrong_or_ambiguous",
  "off_topic",
  "too_easy",
  "other",
]);

function feedbackPayload(value: unknown): FeedbackPayload {
  if (!isRecord(value)) {
    invalid("feedback", "an object");
  }
  const vote = value.vote;
  if (vote !== "up" && vote !== "down") {
    invalid("feedback.vote", '"up" or "down"');
  }
  let reason: FeedbackPayload["reason"] = null;
  if (value.reason !== undefined && value.reason !== null) {
    if (
      typeof value.reason !== "string" ||
      !FEEDBACK_REASONS.has(
        value.reason as NonNullable<FeedbackCreate["reason"]>,
      )
    ) {
      invalid("feedback.reason", "a valid feedback reason");
    }
    reason = value.reason as FeedbackPayload["reason"];
  }
  let comment: string | null = null;
  if (value.comment !== undefined && value.comment !== null) {
    if (typeof value.comment !== "string") {
      invalid("feedback.comment", "text");
    }
    const trimmed = value.comment.trim().slice(0, 500);
    comment = trimmed || null;
  }
  return vote === "down"
    ? { vote, reason, comment }
    : { vote, reason: null, comment: null };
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
    optionalList(value.messages, "messages", (entry, index): ChatMessageIn => {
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
  ingest: (message) => {
    const ingestRequest = ingestBody(message);
    return callBackend(INGEST_TIMEOUT_MS, (signal) =>
      api.lectures.ingestLecture({ ingestRequest }, { signal }),
    );
  },

  getQuizData: async (message) => {
    const tum_stream_id = streamId(message.tum_stream_id);
    const data = await callBackend(DEFAULT_TIMEOUT_MS, (signal) =>
      api.lectures.getQuizData({ tum_stream_id }, { signal }),
    );
    if (!Array.isArray(data.questions) || !Array.isArray(data.break_slots)) {
      throw new BackendError("The quiz server sent incomplete quiz data.");
    }
    return data;
  },

  submitAttempt: async (message) => {
    const question_id = questionId(message.question_id);
    const attempt = attemptPayload(message.attempt);
    const { shareAnonymousStats } = await getSettings();
    if (!shareAnonymousStats) {
      return { recorded: false };
    }
    const dedup_key = await getDedupKey(question_id);
    return callBackend(DEFAULT_TIMEOUT_MS, (signal) =>
      api.analytics.submitAttempt(
        { question_id, attemptCreate: { dedup_key, ...attempt } },
        { signal },
      ),
    );
  },

  submitFeedback: async (message) => {
    const question_id = questionId(message.question_id);
    const feedback = feedbackPayload(message.feedback);
    const { shareAnonymousStats } = await getSettings();
    if (!shareAnonymousStats) {
      // Like attempts: nothing goes to the lecturer while sharing is off.
      throw new InvalidMessageError(
        'Question feedback is only sent while "Share anonymous stats" is on.',
      );
    }
    const dedup_key = await getDedupKey(question_id);
    return callBackend(DEFAULT_TIMEOUT_MS, (signal) =>
      api.analytics.submitFeedback(
        { question_id, feedbackCreate: { dedup_key, ...feedback } },
        { signal },
      ),
    );
  },

  deleteFeedback: async (message) => {
    const question_id = questionId(message.question_id);
    const dedup_key = await getDedupKey(question_id);
    return callBackend(DEFAULT_TIMEOUT_MS, (signal) =>
      api.analytics.deleteFeedback({ question_id, dedup_key }, { signal }),
    );
  },

  rephraseQuestion: (message) => {
    const question_id = questionId(message.question_id);
    const body = { force_new: message.force_new === true };
    return callBackend(AI_TIMEOUT_MS, (signal) =>
      api.questions.rephraseQuestion({ question_id, body }, { signal }),
    );
  },

  generateWeakSpotQuestions: (message) => {
    const tum_stream_id = streamId(message.tum_stream_id);
    const body = weakSpotBody(message.request);
    return callBackend(AI_TIMEOUT_MS, (signal) =>
      api.questions.generateWeakSpotQuestions(
        { tum_stream_id, body },
        { signal },
      ),
    );
  },

  explainPause: (message) => {
    const tum_stream_id = streamId(message.tum_stream_id);
    const explainRequest = explainBody(message.request);
    return callBackend(AI_TIMEOUT_MS, (signal) =>
      api.chat.explainLecture({ tum_stream_id, explainRequest }, { signal }),
    );
  },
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
