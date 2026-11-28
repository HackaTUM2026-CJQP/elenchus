/**
 * The lecture summary's practice logic without React: which questions
 * "Retry mistakes" asks and in which form, what "Practice weak areas" asks
 * the backend for, and how a practice question is answered.
 */
import type {
  GeneratedQuestion,
  RephraseOut,
  TimeWindow,
  WeakSpotRequest,
} from "@/lib/api-client";
import {
  isMistake,
  type AskedQuestion,
  type AskedQuestionContent,
} from "@/lib/export/asked-questions";
import {
  identityOrder,
  reshuffleOrder,
  shuffled,
  type RandomSource,
} from "@/lib/quiz/quiz-flow";

/** The number of new questions "Practice weak areas" asks for. */
export const WEAK_SPOT_QUESTION_COUNT = 3;
/** The backend's limits on a weak-spot request. */
export const MAX_WEAK_SPOT_QUESTION_IDS = 100;
export const MAX_WEAK_SPOT_WINDOWS = 20;

/** One question of a retry or practice round, as the runner shows it. */
export interface PracticeItem {
  /** Unique within the round. */
  key: string;
  /** The lecture question a retry belongs to; null for new questions. */
  questionId: string | null;
  /** The rephrased variant shown, if any. */
  rephraseId: string | null;
  text: string;
  options: readonly string[];
  correctOptionIndex: number;
  explanation: string;
  /** Recording second where the lecture explains the answer. */
  answerTimestampSec: number;
  /** Display position → index into `options`. */
  order: number[];
  /** Shown above the question, e.g. "Reworded question". */
  note: string | null;
}

/** How "Retry mistakes" asks one question. */
export type RetryForm =
  /** Wrongly answered: a freshly worded variant from the backend. */
  | "rephrase"
  /** Skipped: the original question with its options in a new order. */
  | "shuffle";

export interface RetryTarget {
  question: AskedQuestionContent;
  form: RetryForm;
}

/** Wrong and skipped questions, in the order they were asked. */
export function retryTargets(asked: readonly AskedQuestion[]): RetryTarget[] {
  return asked
    .filter((item) => isMistake(item.result))
    .map((item) => ({
      question: item.question,
      form: item.result === "skipped" ? "shuffle" : "rephrase",
    }));
}

/**
 * Whether "Retry mistakes" should ask the backend for a new wording: when
 * none is stored yet, or the stored one was already used in a retry (the
 * student would recognize it).
 */
export function needsFreshRephrase(
  stored: RephraseOut | undefined,
  lastRetryRephraseId: string | null | undefined,
): boolean {
  return !stored || stored.id === lastRetryRephraseId;
}

/** The original question, its options in an order that differs from the
 * stored one (what the student saw unless they rewatched). */
export function itemFromQuestion(
  question: AskedQuestionContent,
  random: RandomSource,
  note: string | null = null,
): PracticeItem {
  return {
    key: `question-${question.id}`,
    questionId: question.id,
    rephraseId: null,
    text: question.question_text,
    options: question.options,
    correctOptionIndex: question.correct_option_index,
    explanation: question.explanation,
    answerTimestampSec: question.answer_timestamp_sec,
    order: reshuffleOrder(identityOrder(question.options.length), random),
    note,
  };
}

/** A rephrased variant of a lecture question, options shuffled. */
export function itemFromRephrase(
  question: AskedQuestionContent,
  rephrase: RephraseOut,
  random: RandomSource,
): PracticeItem {
  return {
    key: `rephrase-${rephrase.id}`,
    questionId: question.id,
    rephraseId: rephrase.id,
    text: rephrase.question_text,
    options: rephrase.options,
    correctOptionIndex: rephrase.correct_option_index,
    explanation: rephrase.explanation,
    answerTimestampSec: question.answer_timestamp_sec,
    order: shuffled(identityOrder(rephrase.options.length), random),
    note: "Reworded question",
  };
}

/** A new question from "Practice weak areas", options shuffled. */
export function itemFromGenerated(
  generated: GeneratedQuestion,
  index: number,
  random: RandomSource,
): PracticeItem {
  return {
    key: `generated-${index}-${generated.id}`,
    questionId: null,
    rephraseId: null,
    text: generated.question_text,
    options: generated.options,
    correctOptionIndex: generated.correct_option_index,
    explanation: generated.explanation,
    answerTimestampSec: generated.answer_timestamp_sec,
    order: shuffled(identityOrder(generated.options.length), random),
    note: generated.topic_tag || null,
  };
}

/** Overlapping or touching windows merged, sorted by start. */
export function mergeWindows(windows: readonly TimeWindow[]): TimeWindow[] {
  const sorted = windows
    .filter(
      (window) =>
        Number.isFinite(window.start_sec) &&
        Number.isFinite(window.end_sec) &&
        window.end_sec > window.start_sec,
    )
    .map((window) => ({
      start_sec: Math.max(0, window.start_sec),
      end_sec: window.end_sec,
    }))
    .filter((window) => window.end_sec > window.start_sec)
    .sort((a, b) => a.start_sec - b.start_sec);
  const merged: TimeWindow[] = [];
  for (const window of sorted) {
    const last = merged.at(-1);
    if (last && window.start_sec <= last.end_sec) {
      last.end_sec = Math.max(last.end_sec, window.end_sec);
    } else {
      merged.push({ ...window });
    }
  }
  return merged;
}

/**
 * What "Practice weak areas" asks for: new questions on the parts of the
 * lecture behind the wrong and skipped answers (their question IDs and the
 * time windows they cover). Without mistakes it covers every asked
 * question; with nothing asked the backend uses the whole processed part.
 */
export function weakSpotRequest(
  asked: readonly AskedQuestion[],
  count = WEAK_SPOT_QUESTION_COUNT,
): WeakSpotRequest {
  const mistakes = asked.filter((item) => isMistake(item.result));
  // Wrong answers first: they matter more than skips when trimming.
  const weak = (mistakes.length > 0 ? mistakes : asked)
    .slice()
    .sort(
      (a, b) => Number(a.result === "skipped") - Number(b.result === "skipped"),
    );
  if (weak.length === 0) {
    return { count };
  }
  const chosen = weak.slice(0, MAX_WEAK_SPOT_QUESTION_IDS);
  let windows = mergeWindows(
    chosen.map((item) => ({
      start_sec: item.question.covered_start_sec,
      end_sec: item.question.covered_end_sec,
    })),
  );
  if (windows.length > MAX_WEAK_SPOT_WINDOWS) {
    // Keep the longest stretches, back in time order.
    windows = windows
      .slice()
      .sort((a, b) => b.end_sec - b.start_sec - (a.end_sec - a.start_sec))
      .slice(0, MAX_WEAK_SPOT_WINDOWS)
      .sort((a, b) => a.start_sec - b.start_sec);
  }
  const request: WeakSpotRequest = {
    question_ids: chosen.map((item) => item.question.id),
    count,
  };
  if (windows.length > 0) {
    request.time_windows = windows;
  }
  return request;
}

/** The outcome of answering a practice item at a display position. */
export function answerPracticeItem(
  item: PracticeItem,
  displayIndex: number,
): { selectedOptionIndex: number; isCorrect: boolean } | null {
  const selectedOptionIndex = item.order[displayIndex];
  if (selectedOptionIndex === undefined) {
    return null;
  }
  return {
    selectedOptionIndex,
    isCorrect: selectedOptionIndex === item.correctOptionIndex,
  };
}
