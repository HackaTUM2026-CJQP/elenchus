/**
 * The state the content script's React UI renders, kept outside React so
 * the lecture controller (plain TypeScript) can change it. React reads it
 * with `useSyncExternalStore`.
 */
import { useSyncExternalStore } from "react";

import type { QuizDataOut } from "@/lib/api-client";
import type { FeedbackPayload } from "@/lib/messaging";
import type { QuizFlowState } from "@/lib/quiz/quiz-flow";
import type { BlockOutcome, LectureSession } from "@/lib/session-store";

export interface UiLecture {
  tumStreamId: number;
  courseSlug: string;
  title: string | null;
  /** Player time = recording time − startOffset. */
  startOffsetSec: number;
}

/** Where a quiz stands, which sets the colour of its mark: `upcoming` while
 * it can still pause the video, otherwise how the block went. */
export type QuizMarkerState = "upcoming" | BlockOutcome;

/** A quiz's mark on TUM Live's progress bar. */
export interface QuizMarker {
  /** Player seconds (not recording seconds). */
  atSec: number;
  state: QuizMarkerState;
}

export interface ContentState {
  lecture: UiLecture | null;
  /** The quiz block on screen (or behind the "Back to Quiz" pill). */
  quiz: QuizFlowState | null;
  /** The lecture summary card is open. */
  summaryOpen: boolean;
  /** The open summary stepped aside while the student rewatches a part of
   * the lecture from "Retry mistakes", "Practice weak areas" or "Review
   * answers"; its "Back to …" pill brings it back as it was. */
  summaryRewatching: boolean;
  session: LectureSession | null;
  /** The lecture's questions for the summary; null until loaded. */
  quizData: QuizDataOut | null;
  /** The backend refused the lecture because its course's lecturer hasn't
   * enabled quizzes: no quiz and no "Explain what just happened". */
  courseNotEnabled: boolean;
  /** The planned quizzes, in time order; empty while quizzes are off. */
  quizMarkers: QuizMarker[];
  /** "Share anonymous stats" is on. Question feedback goes to the lecturer
   * like answers do, so its buttons only show then. */
  shareAnonymousStats: boolean;
  /** Quizzes are on for this lecture (the student's settings). */
  quizzesEnabled: boolean;
  /** Follow TUM Live's dark mode. */
  dark: boolean;
  /** Changes whenever the card should take the keyboard focus again (a new
   * question, back from rewatching). */
  focusKey: number;
}

/** What the UI can ask the lecture controller to do. */
export interface ContentActions {
  answer(displayIndex: number): void;
  next(): void;
  rewatch(): void;
  backToQuiz(): void;
  skip(): void;
  continueWatching(): void;
  closeSummary(): void;
  /** Jumps the player to a recording second (summary timestamps). */
  seekToRecording(recordingSec: number): void;
  /** Plays the lecture from a recording second while the summary waits
   * behind its "Back to …" pill. */
  rewatchFromSummary(recordingSec: number): void;
  /** Brings the summary back from rewatching, as it was. */
  backToSummary(): void;
  submitFeedback(questionId: string, feedback: FeedbackPayload): void;
  clearFeedback(questionId: string): void;
  /** Forgets the lecture's quiz progress, so every quiz pauses the video
   * again. Rejects when the progress could not be deleted. */
  resetProgress(): Promise<void>;
  /** Closes the summary and plays the recording from the beginning. */
  watchFromStart(): void;
}

export interface Store<T> {
  get(): T;
  set(update: Partial<T> | ((current: T) => Partial<T>)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(update) {
      const patch = typeof update === "function" ? update(state) : update;
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const initialContentState: ContentState = {
  lecture: null,
  quiz: null,
  summaryOpen: false,
  summaryRewatching: false,
  session: null,
  quizData: null,
  courseNotEnabled: false,
  quizMarkers: [],
  // Off until the settings are loaded, so the buttons never flash.
  shareAnonymousStats: false,
  quizzesEnabled: true,
  dark: false,
  focusKey: 0,
};

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
