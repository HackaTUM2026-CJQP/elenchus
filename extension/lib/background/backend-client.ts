/**
 * The backend client. Only the background script imports it: content scripts
 * and the popup go through `sendBackgroundMessage` (see `lib/messaging.ts`).
 *
 * Requests never carry cookies or a referrer, and every request has a
 * timeout. Method names follow the backend's OpenAPI operation IDs.
 */
import type {
  AttemptCreate,
  AttemptRecorded,
  ExplainOut,
  ExplainRequest,
  IngestRequest,
  IngestResponse,
  QuizDataOut,
  RephraseOut,
  RephraseRequest,
  WeakSpotQuestionsOut,
  WeakSpotRequest,
} from "@/lib/api-types";
import { resolveBackendUrl } from "@/lib/backend-url";
import { isRecord } from "@/lib/messaging";

export const BACKEND_URL = resolveBackendUrl(import.meta.env.WXT_BACKEND_URL);

/** Plain reads and writes. */
const DEFAULT_TIMEOUT_MS = 15_000;
/** Ingest asks TUM Live for the recording before it answers. */
const INGEST_TIMEOUT_MS = 45_000;
/** Rephrasing, practice questions and explanations wait for the AI model
 * (the backend allows it 120 s, plus one fallback model). */
const AI_TIMEOUT_MS = 180_000;

/** A failed backend call; `status` is the HTTP status when it answered. */
export class BackendError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "BackendError";
    this.status = status;
  }
}

interface RequestOptions {
  body?: unknown;
  timeoutMs?: number;
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  { body, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${BACKEND_URL}${path}`, {
        method,
        headers:
          body === undefined
            ? { Accept: "application/json" }
            : {
                Accept: "application/json",
                "Content-Type": "application/json",
              },
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      throw controller.signal.aborted
        ? timeoutError(timeoutMs)
        : new BackendError(
            "Can't reach the quiz server. Is the backend running?",
          );
    }
    if (!response.ok) {
      throw new BackendError(await errorDetail(response), response.status);
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw controller.signal.aborted
        ? timeoutError(timeoutMs)
        : new BackendError(
            "The quiz server sent an unreadable answer.",
            response.status,
          );
    }
  } finally {
    clearTimeout(timer);
  }
}

function timeoutError(timeoutMs: number): BackendError {
  return new BackendError(
    `The quiz server did not answer within ${Math.round(timeoutMs / 1000)} seconds.`,
  );
}

/** The readable part of a FastAPI error (`{"detail": ...}`). */
async function errorDetail(response: Response): Promise<string> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const detail = isRecord(body) ? body.detail : undefined;
  if (typeof detail === "string" && detail) {
    return detail;
  }
  // Validation errors (422) are a list of { loc, msg }.
  if (Array.isArray(detail) && isRecord(detail[0])) {
    const { loc, msg } = detail[0];
    const where = Array.isArray(loc)
      ? loc.filter((part) => part !== "body").join(".")
      : "";
    if (typeof msg === "string") {
      return where ? `${where}: ${msg}` : msg;
    }
  }
  return `The quiz server answered with HTTP ${response.status}.`;
}

function lecturePath(tumStreamId: number, rest: string): string {
  return `/api/lectures/${tumStreamId}/${rest}`;
}

function questionPath(questionId: string, rest: string): string {
  return `/api/questions/${encodeURIComponent(questionId)}/${rest}`;
}

export const backend = {
  /** `lectures.ingestLecture`: idempotent; starts processing when new. */
  ingestLecture(body: IngestRequest): Promise<IngestResponse> {
    return request("POST", "/api/lectures/ingest", {
      body,
      timeoutMs: INGEST_TIMEOUT_MS,
    });
  },

  /** `lectures.getQuizData`: 404 while the lecture is unknown. */
  async getQuizData(tumStreamId: number): Promise<QuizDataOut> {
    const data = await request<QuizDataOut>(
      "GET",
      lecturePath(tumStreamId, "quiz-data"),
    );
    if (
      !isRecord(data) ||
      !Array.isArray(data.questions) ||
      !Array.isArray(data.break_slots)
    ) {
      throw new BackendError("The quiz server sent incomplete quiz data.");
    }
    return data;
  },

  /** `analytics.submitAttempt`. */
  submitAttempt(
    questionId: string,
    body: AttemptCreate,
  ): Promise<AttemptRecorded> {
    return request("POST", questionPath(questionId, "attempts"), { body });
  },

  /** `questions.rephraseQuestion`: cached unless `force_new`. */
  rephraseQuestion(
    questionId: string,
    body: RephraseRequest,
  ): Promise<RephraseOut> {
    return request("POST", questionPath(questionId, "rephrase"), {
      body,
      timeoutMs: AI_TIMEOUT_MS,
    });
  },

  /** `questions.generateWeakSpotQuestions`. */
  generateWeakSpotQuestions(
    tumStreamId: number,
    body: WeakSpotRequest,
  ): Promise<WeakSpotQuestionsOut> {
    return request("POST", lecturePath(tumStreamId, "weak-spot-questions"), {
      body,
      timeoutMs: AI_TIMEOUT_MS,
    });
  },

  /** `chat.explainLecture`. */
  explainLecture(
    tumStreamId: number,
    body: ExplainRequest,
  ): Promise<ExplainOut> {
    return request("POST", lecturePath(tumStreamId, "explain"), {
      body,
      timeoutMs: AI_TIMEOUT_MS,
    });
  },
};
