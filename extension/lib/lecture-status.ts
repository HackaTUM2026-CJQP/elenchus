/**
 * What the content script knows about the lecture in its tab, in the shape
 * the popup shows it (see `lib/tab-messaging.ts`).
 */
import type { QuizDataOut } from "@/lib/api-client";
import type { LectureScore } from "@/lib/session-store";

/** The backend's processing status of a lecture. */
export type LectureStatus = QuizDataOut["status"];

export type LecturePhase =
  /** Finding the player or asking the backend for the first time. */
  | "loading"
  /** The backend is still preparing the first ~25 minutes. */
  | "processing"
  /** Quizzes are ready (later parts may still be processing). */
  | "ready"
  /** Processing finished, but no quiz could be generated. */
  | "no_questions"
  /** The backend could not process this recording. */
  | "failed"
  /** The course's lecturer hasn't enabled quizzes: the backend refuses the
   * lecture (HTTP 403), so no quiz is shown and the video is never paused. */
  | "course_not_enabled"
  /** The backend can't be reached right now. */
  | "offline";

export interface LectureStatusSnapshot {
  tumStreamId: number;
  courseSlug: string;
  /** The course's name from TUM Live, e.g. "Introduction to Programming
   * (CIT5230000)", when known. */
  courseName: string | null;
  title: string | null;
  phase: LecturePhase;
  /** The backend's processing status, null before it answered. */
  backendStatus: LectureStatus | null;
  /** A user-facing reason for `failed`, `course_not_enabled` and
   * `offline`. */
  message: string | null;
  /** Recording second up to which quizzes are prepared. */
  processedUntilSec: number;
  speechEndSec: number | null;
  /** Active questions available for this lecture. */
  questionCount: number;
  finishedBlocks: number;
  /** Where the next planned quiz is, in player seconds (the time the student
   * sees in the player), if one is planned. */
  nextQuizAtSec: number | null;
  score: LectureScore;
}

/** The answer to the popup's `getLectureStatus` message. */
export type LecturePageStatus =
  | { kind: "no_recording" }
  | { kind: "recording"; lecture: LectureStatusSnapshot };

/** The phase that a quiz-data response means. */
export function phaseFromQuizData(
  quizData: Pick<QuizDataOut, "status" | "questions">,
): LecturePhase {
  switch (quizData.status) {
    case "failed":
      return "failed";
    case "pending":
    case "processing_first_chunk":
      return "processing";
    case "first_chunk_ready":
      return quizData.questions.length > 0 ? "ready" : "processing";
    case "completed":
      return quizData.questions.length > 0 ? "ready" : "no_questions";
  }
}

/** The status the backend answers with when the course's lecturer hasn't
 * enabled quizzes (ingest, quiz data and the other student endpoints). */
export const COURSE_NOT_ENABLED_STATUS = 403;

/** Why the lecture couldn't be loaded, from the HTTP status of the failed
 * ingest or quiz-data call (undefined when the backend didn't answer). Only
 * `offline` is worth retrying: a refused course stays refused until its
 * lecturer turns quizzes on, so the student reloads the page then. */
export function loadFailurePhase(
  status: number | undefined,
): Extract<LecturePhase, "course_not_enabled" | "failed" | "offline"> {
  if (status === COURSE_NOT_ENABLED_STATUS) {
    return "course_not_enabled";
  }
  if (status !== undefined && status >= 400 && status < 500) {
    // TUM Live doesn't know the recording, or the request was refused.
    return "failed";
  }
  return "offline";
}

/** Whether the backend is still working on the lecture, so quiz data should
 * be fetched again later. */
export function isStillProcessing(status: LectureStatus): boolean {
  return (
    status === "pending" ||
    status === "processing_first_chunk" ||
    status === "first_chunk_ready"
  );
}
