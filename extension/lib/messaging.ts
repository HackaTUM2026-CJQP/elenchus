/**
 * The typed message protocol between the extension's parts.
 *
 * Content scripts and the popup never talk to the backend themselves: they
 * send a {@link BackgroundMessage} with {@link sendBackgroundMessage}, the
 * background script (`entrypoints/background.ts`) calls the backend and
 * answers with a {@link MessageResult} envelope. This keeps page CORS and
 * mixed content (https page, http backend) out of the way, and it is the one
 * place that decides what leaves the browser.
 */
import type {
  AttemptCreate,
  AttemptRecorded,
  ExplainOut,
  ExplainRequest,
  FeedbackCounts,
  FeedbackCreate,
  FeedbackRecorded,
  IngestRequest,
  IngestResponse,
  QuizDataOut,
  RephraseOut,
  WeakSpotQuestionsOut,
  WeakSpotRequest,
} from "@/lib/api-client";

/** The envelope of every answer: data, or an error message and, when the
 * backend answered, its HTTP status. */
export type MessageResult<T> =
  { ok: true; data: T } | { ok: false; error: string; status?: number };

export type MessageFailure = Extract<MessageResult<unknown>, { ok: false }>;

/**
 * An attempt as the content script reports it. The background script adds
 * the anonymous `dedup_key` itself and drops the attempt when the student has
 * turned off "Share anonymous stats".
 */
export type AttemptPayload = Omit<AttemptCreate, "dedup_key">;

/** Thumbs-up / thumbs-down feedback as the content script reports it. */
export type FeedbackPayload = Omit<FeedbackCreate, "dedup_key">;

/**
 * The recording to ingest (the backend also accepts a lecture URL, which
 * the extension never needs) and what TUM Live's watch response told the
 * content script about it. `playlist_urls` let the backend download a
 * recording that needs a login; it uses them only in memory while it
 * processes the lecture and never stores or logs them.
 */
export type IngestMessage = {
  type: "ingest";
  course_slug: string;
  tum_stream_id: number;
} & Pick<
  IngestRequest,
  "title" | "duration_sec" | "silences" | "playlist_urls"
>;

export interface GetQuizDataMessage {
  type: "getQuizData";
  tum_stream_id: number;
}

export interface SubmitAttemptMessage {
  type: "submitAttempt";
  question_id: string;
  attempt: AttemptPayload;
}

export interface SubmitFeedbackMessage {
  type: "submitFeedback";
  question_id: string;
  feedback: FeedbackPayload;
}

export interface DeleteFeedbackMessage {
  type: "deleteFeedback";
  question_id: string;
}

export interface RephraseQuestionMessage {
  type: "rephraseQuestion";
  question_id: string;
  force_new?: boolean;
}

export interface GenerateWeakSpotQuestionsMessage {
  type: "generateWeakSpotQuestions";
  tum_stream_id: number;
  request: WeakSpotRequest;
}

export interface ExplainPauseMessage {
  type: "explainPause";
  tum_stream_id: number;
  request: ExplainRequest;
}

export type BackgroundMessage =
  | IngestMessage
  | GetQuizDataMessage
  | SubmitAttemptMessage
  | SubmitFeedbackMessage
  | DeleteFeedbackMessage
  | RephraseQuestionMessage
  | GenerateWeakSpotQuestionsMessage
  | ExplainPauseMessage;

export type BackgroundMessageType = BackgroundMessage["type"];

/** What the background script answers to each message type. */
export interface BackgroundResponses {
  ingest: IngestResponse;
  getQuizData: QuizDataOut;
  submitAttempt: AttemptRecorded;
  submitFeedback: FeedbackRecorded;
  deleteFeedback: FeedbackCounts;
  rephraseQuestion: RephraseOut;
  generateWeakSpotQuestions: WeakSpotQuestionsOut;
  explainPause: ExplainOut;
}

export const BACKGROUND_MESSAGE_TYPES: readonly BackgroundMessageType[] = [
  "ingest",
  "getQuizData",
  "submitAttempt",
  "submitFeedback",
  "deleteFeedback",
  "rephraseQuestion",
  "generateWeakSpotQuestions",
  "explainPause",
];

export function isBackgroundMessage(
  value: unknown,
): value is { type: BackgroundMessageType } & Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    (BACKGROUND_MESSAGE_TYPES as readonly string[]).includes(value.type)
  );
}

/**
 * Sends a message to the background script and returns its answer. Never
 * throws: a missing or broken answer (for example after the extension was
 * updated and the page still runs the old content script) becomes an error
 * result.
 */
export async function sendBackgroundMessage<M extends BackgroundMessage>(
  message: M,
): Promise<MessageResult<BackgroundResponses[M["type"]]>> {
  try {
    const answer: unknown = await browser.runtime.sendMessage(message);
    if (isMessageResult(answer)) {
      return answer as MessageResult<BackgroundResponses[M["type"]]>;
    }
    return failure("The extension's background script did not answer.");
  } catch (error) {
    return failure(describeError(error));
  }
}

/** Whether a value has the shape of a {@link MessageResult}. */
export function isMessageResult(
  value: unknown,
): value is MessageResult<unknown> {
  if (!isRecord(value) || typeof value.ok !== "boolean") {
    return false;
  }
  if (value.ok) {
    return "data" in value;
  }
  return (
    typeof value.error === "string" &&
    (value.status === undefined || typeof value.status === "number")
  );
}

export function failure(error: string, status?: number): MessageFailure {
  return status === undefined
    ? { ok: false, error }
    : { ok: false, error, status };
}

/** A readable message for anything thrown. */
export function describeError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string" && error) {
    return error;
  }
  return "Something went wrong.";
}

/**
 * Answers a `runtime.onMessage` call asynchronously with the result of
 * `work`, wrapped in the {@link MessageResult} envelope. The listener must
 * return `true` afterwards so the channel stays open; unlike returning a
 * promise, this works in both Chrome and Firefox.
 */
export function respondWith<T>(
  sendResponse: (response: MessageResult<T>) => void,
  work: () => Promise<MessageResult<T>>,
): true {
  work().then(sendResponse, (error: unknown) =>
    sendResponse(failure(describeError(error))),
  );
  return true;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
