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
  /** The backend can't be reached right now. */
  | "offline";

export interface LectureStatusSnapshot {
  tumStreamId: number;
  courseSlug: string;
  /** The course's name from TUM Live, e.g. "Introduction to Deep Learning
   * (IN2346)", when known. */
  courseName: string | null;
  title: string | null;
  phase: LecturePhase;
  /** The backend's processing status, null before it answered. */
  backendStatus: LectureStatus | null;
  /** A user-facing reason for `failed` and `offline`. */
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

/** Whether the backend is still working on the lecture, so quiz data should
 * be fetched again later. */
export function isStillProcessing(status: LectureStatus): boolean {
  return (
    status === "pending" ||
    status === "processing_first_chunk" ||
    status === "first_chunk_ready"
  );
}
