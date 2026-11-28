/**
 * The state of one quiz block while it is on screen: which question is
 * shown, in which option order, whether its feedback is showing, and the
 * result of every question. Pure transitions; the content script performs
 * the side effects (storage, anonymous stats, the player) around them.
 */
import type { QuestionOut } from "@/lib/api-client";

export type QuizPhase =
  /** A question waits for an answer. */
  | "question"
  /** The answer was given; the explanation shows. */
  | "feedback"
  /** "2 of 3 correct" with one dot per question. */
  | "summary";

export type QuestionResult = "correct" | "wrong" | "skipped";

/** The fields of a question the quiz card needs. */
export type QuizQuestion = Pick<
  QuestionOut,
  | "id"
  | "question_text"
  | "options"
  | "correct_option_index"
  | "explanation"
  | "answer_timestamp_sec"
  | "source"
  | "is_verified_by_lecturer"
  | "topic_tag"
>;

export interface QuizFlowState {
  blockId: string;
  breakSlotId: number | null;
  /** Recording second of the block's pause point. */
  triggerTimeSec: number;
  /** Player second where the video paused and where it resumes. */
  resumeAtPlayerSec: number;
  questions: QuizQuestion[];
  /** The question on screen. */
  index: number;
  phase: QuizPhase;
  /** Display position → index into the question's stored options. */
  order: number[];
  /** The stored option index the student picked (in `feedback`). */
  selectedOptionIndex: number | null;
  /** The student rewatched the lecture before answering this question. */
  rewatchedBeforeAnswer: boolean;
  /** One entry per question; null while unanswered. */
  results: (QuestionResult | null)[];
  /** The player is showing the lecture part a "Rewatch this part" button
   * jumped to; the card is hidden behind the "Back to Quiz" pill. */
  rewatching: boolean;
}

/** The answer the content script stores and reports. */
export interface AnswerOutcome {
  questionId: string;
  selectedOptionIndex: number;
  isCorrect: boolean;
  rewatchedBeforeAnswer: boolean;
}

export type RandomSource = () => number;

/** The stored order 0..n-1. */
export function identityOrder(length: number): number[] {
  return Array.from({ length }, (_, index) => index);
}

/** A uniformly shuffled copy (Fisher–Yates). */
export function shuffled<T>(items: readonly T[], random: RandomSource): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * A new order that differs from `current`, so option positions can't be
 * remembered. With one option there is nothing to shuffle.
 */
export function reshuffleOrder(
  current: readonly number[],
  random: RandomSource,
): number[] {
  if (current.length < 2) {
    return [...current];
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const next = shuffled(current, random);
    if (next.some((value, index) => value !== current[index])) {
      return next;
    }
  }
  // A rotation always differs.
  return [...current.slice(1), current[0]!];
}

function firstOpenIndex(
  results: readonly (QuestionResult | null)[],
  from = 0,
): number {
  for (let i = from; i < results.length; i += 1) {
    if (results[i] === null) {
      return i;
    }
  }
  return -1;
}

/**
 * Opens a block. `previousResults` holds results from an earlier visit (the
 * page was reloaded mid-quiz); the block continues at the first open
 * question, or shows its summary when none is left.
 */
export function startQuizFlow(params: {
  blockId: string;
  breakSlotId: number | null;
  triggerTimeSec: number;
  resumeAtPlayerSec: number;
  questions: readonly QuizQuestion[];
  previousResults?: ReadonlyMap<string, QuestionResult>;
}): QuizFlowState {
  const results = params.questions.map(
    (question) => params.previousResults?.get(question.id) ?? null,
  );
  const index = firstOpenIndex(results);
  const current = params.questions[Math.max(0, index)];
  return {
    blockId: params.blockId,
    breakSlotId: params.breakSlotId,
    triggerTimeSec: params.triggerTimeSec,
    resumeAtPlayerSec: params.resumeAtPlayerSec,
    questions: [...params.questions],
    index: index === -1 ? Math.max(0, params.questions.length - 1) : index,
    phase: index === -1 ? "summary" : "question",
    order: identityOrder(current?.options.length ?? 0),
    selectedOptionIndex: null,
    rewatchedBeforeAnswer: false,
    results,
    rewatching: false,
  };
}

export function currentQuestion(state: QuizFlowState): QuizQuestion | null {
  return state.questions[state.index] ?? null;
}

/** Picks the option at a display position. Ignored outside `question`. */
export function answerQuestion(
  state: QuizFlowState,
  displayIndex: number,
): { state: QuizFlowState; outcome: AnswerOutcome } | null {
  const question = currentQuestion(state);
  const optionIndex = state.order[displayIndex];
  if (
    state.phase !== "question" ||
    state.rewatching ||
    !question ||
    optionIndex === undefined
  ) {
    return null;
  }
  const isCorrect = optionIndex === question.correct_option_index;
  const results = [...state.results];
  results[state.index] = isCorrect ? "correct" : "wrong";
  return {
    state: {
      ...state,
      phase: "feedback",
      selectedOptionIndex: optionIndex,
      results,
    },
    outcome: {
      questionId: question.id,
      selectedOptionIndex: optionIndex,
      isCorrect,
      rewatchedBeforeAnswer: state.rewatchedBeforeAnswer,
    },
  };
}

/** From the feedback to the next open question, or to the block summary. */
export function nextQuestion(state: QuizFlowState): QuizFlowState {
  if (state.phase !== "feedback" || state.rewatching) {
    return state;
  }
  const index = firstOpenIndex(state.results, state.index + 1);
  if (index === -1) {
    return { ...state, phase: "summary", selectedOptionIndex: null };
  }
  return {
    ...state,
    index,
    phase: "question",
    order: identityOrder(state.questions[index]?.options.length ?? 0),
    selectedOptionIndex: null,
    rewatchedBeforeAnswer: false,
  };
}

/** "Rewatch this part": hides the card until the student comes back. */
export function beginRewatch(state: QuizFlowState): QuizFlowState {
  if (state.phase === "summary" || state.rewatching) {
    return state;
  }
  return {
    ...state,
    rewatching: true,
    rewatchedBeforeAnswer:
      state.rewatchedBeforeAnswer || state.phase === "question",
  };
}

/** "Back to Quiz": an unanswered question comes back with its options in a
 * new order. */
export function endRewatch(
  state: QuizFlowState,
  random: RandomSource,
): QuizFlowState {
  if (!state.rewatching) {
    return state;
  }
  return {
    ...state,
    rewatching: false,
    order:
      state.phase === "question"
        ? reshuffleOrder(state.order, random)
        : state.order,
  };
}

/**
 * "Skip quiz": every question without a result counts as skipped. Returns
 * the skipped question IDs with the final state.
 */
export function skipQuiz(state: QuizFlowState): {
  state: QuizFlowState;
  skippedQuestionIds: string[];
} {
  const skippedQuestionIds: string[] = [];
  const results = state.results.map((result, index) => {
    if (result !== null) {
      return result;
    }
    const question = state.questions[index];
    if (question) {
      skippedQuestionIds.push(question.id);
    }
    return "skipped" as const;
  });
  return {
    state: {
      ...state,
      results,
      phase: "summary",
      selectedOptionIndex: null,
      rewatching: false,
    },
    skippedQuestionIds,
  };
}

export interface FlowScore {
  correct: number;
  answered: number;
  skipped: number;
  total: number;
}

/** The block's score ("2 of 3 correct"). */
export function flowScore(state: QuizFlowState): FlowScore {
  let correct = 0;
  let answered = 0;
  let skipped = 0;
  for (const result of state.results) {
    if (result === "skipped") {
      skipped += 1;
    } else if (result !== null) {
      answered += 1;
      if (result === "correct") {
        correct += 1;
      }
    }
  }
  return { correct, answered, skipped, total: state.results.length };
}
