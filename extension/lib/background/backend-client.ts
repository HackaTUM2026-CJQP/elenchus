/**
 * The backend, through the SDK that Hey API generates from its OpenAPI
 * schema into `lib/api-client/` (`npm run build:api-client`). Base URL and
 * fetch options (no cookies, no referrer, no HTTP cache) are set in
 * `hey-api.ts`.
 *
 * Only the background script imports this module: content scripts and the
 * popup go through `sendBackgroundMessage` (see `lib/messaging.ts`).
 */
import { ApiClient } from "@/lib/api-client";
import { isRecord } from "@/lib/messaging";

export const api = new ApiClient();

/** Plain reads and writes. */
export const DEFAULT_TIMEOUT_MS = 15_000;
/** Ingest asks TUM Live for the recording before it answers. */
export const INGEST_TIMEOUT_MS = 45_000;
/** Rephrasing, practice questions and explanations wait for the AI model
 * (the backend allows it 120 s, plus one fallback model). */
export const AI_TIMEOUT_MS = 180_000;

/** A failed backend call; `status` is the HTTP status when it answered. */
export class BackendError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "BackendError";
    this.status = status;
  }
}

/** What every SDK method resolves to (it never throws): the parsed body as
 * `data`, or `error` with the parsed error body or the exception, and the
 * response when there was one. */
interface SdkResult {
  data?: unknown;
  error?: unknown;
  response?: Response;
}

/**
 * Runs one SDK call with a timeout and returns its data, or throws a
 * {@link BackendError} with a readable message.
 */
export async function callBackend<R extends SdkResult>(
  timeoutMs: number,
  call: (signal: AbortSignal) => Promise<R>,
): Promise<NonNullable<R["data"]>> {
  const signal = AbortSignal.timeout(timeoutMs);
  let result: R;
  try {
    result = await call(signal);
  } catch (error) {
    throw toBackendError(error, undefined, timeoutMs);
  }
  if (result.error !== undefined || result.data == null) {
    throw toBackendError(result.error, result.response, timeoutMs);
  }
  return result.data;
}

function toBackendError(
  error: unknown,
  response: Response | undefined,
  timeoutMs: number,
): BackendError {
  if (isAbort(error)) {
    return new BackendError(
      `The quiz server did not answer within ${Math.round(timeoutMs / 1000)} seconds.`,
    );
  }
  if (!response) {
    return new BackendError(
      "Can't reach the quiz server. Is the backend running?",
    );
  }
  if (response.ok) {
    return new BackendError(
      "The quiz server sent an unreadable answer.",
      response.status,
    );
  }
  return new BackendError(errorDetail(error, response.status), response.status);
}

/** The timeout fired, while waiting for the response or reading its body. */
function isAbort(error: unknown): boolean {
  return (
    (error instanceof Error || error instanceof DOMException) &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

/** The readable part of a FastAPI error body (`{"detail": ...}`). */
function errorDetail(body: unknown, status: number): string {
  const detail = isRecord(body) ? body.detail : undefined;
  if (typeof detail === "string" && detail) {
    return detail;
  }
  // Validation errors (422) are a list of { loc, msg }; the rejected input
  // that comes with them is never shown.
  if (Array.isArray(detail) && isRecord(detail[0])) {
    const { loc, msg } = detail[0];
    const where = Array.isArray(loc)
      ? loc.filter((part) => part !== "body").join(".")
      : "";
    if (typeof msg === "string") {
      return where ? `${where}: ${msg}` : msg;
    }
  }
  return `The quiz server answered with HTTP ${status}.`;
}
