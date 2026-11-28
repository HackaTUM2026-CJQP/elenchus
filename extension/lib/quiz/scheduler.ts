/**
 * Where the quizzes of a lecture go and which questions each one asks.
 *
 * Pure functions without side effects, so the rules of `userExperience.md`
 * can be unit tested: targets come from the settings ("every N minutes" or
 * "N times per lecture"), each target snaps to the next good break slot
 * after it, quizzes are at least {@link MIN_QUIZ_SPACING_SEC} apart, nothing
 * is planned beyond the processed part of the lecture, and blocks the
 * student already started or finished stay where they were.
 *
 * All times are seconds into the recording (not player time).
 */
import type { BreakSlotOut, QuestionOut } from "@/lib/api-client";
import type { QuizBlockRecord } from "@/lib/session-store";
import {
  MIN_QUIZ_SPACING_SEC,
  targetQuizSpacingSec,
  type QuizFrequency,
} from "@/lib/settings";

/** How far after the first slot past a target a better slot may be chosen. */
export const SNAP_LOOKAHEAD_SEC = 120;

/** Used for "N times per lecture" while the length of the speech is
 * unknown. */
const FALLBACK_SPACING_SEC = 20 * 60;

/** Rounding slack when comparing seconds. */
const EPSILON = 0.001;

export type PlannedQuizState = "planned" | "in_progress" | "finished";

export interface PlannedQuiz {
  /** Stable per lecture: `slot-<break slot id>`, or the stored block's ID. */
  blockId: string;
  breakSlotId: number | null;
  /** Recording second at which the video pauses. */
  timeSec: number;
  /** The part of the lecture the block asks about, `(windowStartSec,
   * timeSec]`. */
  windowStartSec: number;
  /** In the order they are asked. */
  questionIds: string[];
  /** The questions of the block the student has not answered or skipped. */
  pendingQuestionIds: string[];
  state: PlannedQuizState;
}

export interface SchedulerInput {
  /** Any order; slots beyond `processedUntilSec` are ignored. */
  breakSlots: readonly BreakSlotOut[];
  /** Active questions. */
  questions: readonly QuestionOut[];
  speechStartSec: number;
  /** End of the speech when known (the "N times per lecture" spread). */
  speechEndSec: number | null;
  processedUntilSec: number;
  /** Whether the whole lecture is processed, so the last break slot is the
   * real end of the lecture. */
  fullyProcessed: boolean;
  frequency: QuizFrequency;
  questionsPerQuiz: number;
  /** The blocks of the student's session (started or finished). */
  blocks: readonly QuizBlockRecord[];
  /** Questions the student answered or skipped, in any block. */
  answeredQuestionIds: ReadonlySet<string>;
}

export function blockIdForSlot(breakSlotId: number): string {
  return `slot-${breakSlotId}`;
}

/**
 * Picks up to `count` questions for a block: pinned mandatory questions
 * first, then the most important ones (earlier ones on a tie). The result is
 * in lecture order, the order in which they are asked.
 */
export function selectBlockQuestions(
  candidates: readonly QuestionOut[],
  count: number,
): QuestionOut[] {
  const ranked = [...candidates].sort(
    (a, b) =>
      Number(b.is_pinned_mandatory) - Number(a.is_pinned_mandatory) ||
      b.importance_score - a.importance_score ||
      a.answer_timestamp_sec - b.answer_timestamp_sec ||
      a.id.localeCompare(b.id),
  );
  return ranked
    .slice(0, Math.max(0, count))
    .sort(
      (a, b) =>
        a.answer_timestamp_sec - b.answer_timestamp_sec ||
        a.id.localeCompare(b.id),
    );
}

interface Candidate {
  slot: BreakSlotOut;
  questions: QuestionOut[];
}

/**
 * Plans every quiz of the lecture that the processed data allows, in time
 * order. Started and finished blocks keep their place and questions; new
 * quizzes are placed between them.
 */
export function planQuizzes(input: SchedulerInput): PlannedQuiz[] {
  const speechStart = Math.max(0, input.speechStartSec);
  const slots = input.breakSlots
    .filter(
      (slot) =>
        Number.isFinite(slot.timestamp_sec) &&
        slot.timestamp_sec > speechStart + EPSILON &&
        slot.timestamp_sec <= input.processedUntilSec + EPSILON,
    )
    .sort((a, b) => a.timestamp_sec - b.timestamp_sec || a.id - b.id);

  const questionsById = new Map(input.questions.map((q) => [q.id, q]));
  const fixed = fixedBlocks(input, questionsById);

  // Questions that can't be asked again: answered ones and the ones that
  // belong to a stored block.
  const used = new Set(input.answeredQuestionIds);
  for (const block of fixed) {
    block.questionIds.forEach((id) => used.add(id));
  }
  const takenSlots = new Set(
    fixed.flatMap((block) =>
      block.breakSlotId === null ? [] : [block.breakSlotId],
    ),
  );

  const nextTarget = targetFunction(input, speechStart);
  const plan: PlannedQuiz[] = [];
  let previous = speechStart;
  let hasPrevious = false;
  let fixedIndex = 0;

  // Every round places a quiz or a fixed block, so this always ends.
  for (let round = 0; round <= slots.length + fixed.length; round += 1) {
    const nextFixed = fixed[fixedIndex];
    const earliest = Math.max(
      nextTarget(previous),
      previous + MIN_QUIZ_SPACING_SEC,
    );
    const latest = nextFixed
      ? nextFixed.timeSec - MIN_QUIZ_SPACING_SEC
      : Number.POSITIVE_INFINITY;
    const candidate = pickSlot({
      slots,
      earliest,
      latest,
      previous,
      firstWindow: !hasPrevious,
      minimumSlotSec: previous + MIN_QUIZ_SPACING_SEC,
      fullyProcessed: input.fullyProcessed,
      questions: input.questions,
      used,
      takenSlots,
      questionsPerQuiz: input.questionsPerQuiz,
    });
    if (candidate) {
      const questionIds = candidate.questions.map((q) => q.id);
      questionIds.forEach((id) => used.add(id));
      takenSlots.add(candidate.slot.id);
      plan.push({
        blockId: blockIdForSlot(candidate.slot.id),
        breakSlotId: candidate.slot.id,
        timeSec: candidate.slot.timestamp_sec,
        windowStartSec: previous,
        questionIds,
        pendingQuestionIds: [...questionIds],
        state: "planned",
      });
      previous = candidate.slot.timestamp_sec;
      hasPrevious = true;
      continue;
    }
    if (nextFixed) {
      plan.push({ ...nextFixed, windowStartSec: previous });
      previous = nextFixed.timeSec;
      hasPrevious = true;
      fixedIndex += 1;
      continue;
    }
    break;
  }
  return plan;
}

/** The stored blocks as plan entries, in time order. */
function fixedBlocks(
  input: SchedulerInput,
  questionsById: ReadonlyMap<string, QuestionOut>,
): PlannedQuiz[] {
  return [...input.blocks]
    .filter((block) => Number.isFinite(block.triggerTimeSec))
    .sort((a, b) => a.triggerTimeSec - b.triggerTimeSec)
    .map((block): PlannedQuiz => {
      const pending =
        block.status === "finished"
          ? []
          : block.questionIds.filter(
              (id) =>
                questionsById.has(id) && !input.answeredQuestionIds.has(id),
            );
      return {
        blockId: block.id,
        breakSlotId: block.breakSlotId,
        timeSec: block.triggerTimeSec,
        windowStartSec: block.triggerTimeSec,
        questionIds: [...block.questionIds],
        pendingQuestionIds: pending,
        state:
          block.status === "finished" || pending.length === 0
            ? "finished"
            : "in_progress",
      };
    });
}

/** The target time of the quiz after one at `previous`. */
function targetFunction(
  input: SchedulerInput,
  speechStart: number,
): (previous: number) => number {
  const { frequency } = input;
  if (frequency.mode === "interval") {
    const spacing = targetQuizSpacingSec(frequency, 0);
    return (previous) => previous + spacing;
  }
  const speechEnd = input.speechEndSec;
  if (speechEnd === null || !(speechEnd > speechStart)) {
    return (previous) => previous + FALLBACK_SPACING_SEC;
  }
  // N evenly spread targets, the last one at the end of the speech; after a
  // quiz that snapped late, the next grid point after it.
  const step = targetQuizSpacingSec(frequency, speechEnd - speechStart);
  return (previous) => {
    const k = Math.max(
      1,
      Math.floor((previous - speechStart) / step + EPSILON) + 1,
    );
    return Math.min(speechStart + k * step, Math.max(speechEnd, previous));
  };
}

interface PickOptions {
  slots: readonly BreakSlotOut[];
  earliest: number;
  latest: number;
  previous: number;
  firstWindow: boolean;
  minimumSlotSec: number;
  fullyProcessed: boolean;
  questions: readonly QuestionOut[];
  used: ReadonlySet<string>;
  takenSlots: ReadonlySet<number>;
  questionsPerQuiz: number;
}

/**
 * The break slot for the next quiz: the best-rated slot within
 * {@link SNAP_LOOKAHEAD_SEC} after the first slot past `earliest`, as long
 * as the block would have questions; otherwise later slots. When the target
 * lies past the last slot of a fully processed lecture, the last slot (the
 * end of the lecture) is used if it is far enough from the previous quiz.
 */
function pickSlot(options: PickOptions): Candidate | null {
  const { slots, earliest, latest } = options;
  const available = slots.filter(
    (slot) =>
      !options.takenSlots.has(slot.id) &&
      slot.timestamp_sec <= latest + EPSILON,
  );
  let index = available.findIndex(
    (slot) => slot.timestamp_sec >= earliest - EPSILON,
  );
  if (index === -1) {
    const last = slots.at(-1);
    if (
      options.fullyProcessed &&
      last &&
      available.at(-1) === last &&
      last.timestamp_sec >= options.minimumSlotSec - EPSILON
    ) {
      const questions = blockQuestions(options, last);
      return questions.length > 0 ? { slot: last, questions } : null;
    }
    return null;
  }
  while (index < available.length) {
    const first = available[index]!;
    let best = first;
    let bestIndex = index;
    for (let i = index + 1; i < available.length; i += 1) {
      const slot = available[i]!;
      if (slot.timestamp_sec > first.timestamp_sec + SNAP_LOOKAHEAD_SEC) {
        break;
      }
      if (slot.quality_score > best.quality_score) {
        best = slot;
        bestIndex = i;
      }
    }
    const questions = blockQuestions(options, best);
    if (questions.length > 0) {
      return { slot: best, questions };
    }
    index = bestIndex + 1;
  }
  return null;
}

/** The questions a block at `slot` would ask: unused questions explained
 * since the previous quiz. */
function blockQuestions(
  options: PickOptions,
  slot: BreakSlotOut,
): QuestionOut[] {
  const candidates = options.questions.filter(
    (q) =>
      !options.used.has(q.id) &&
      q.answer_timestamp_sec <= slot.timestamp_sec + EPSILON &&
      (options.firstWindow || q.answer_timestamp_sec > options.previous),
  );
  return selectBlockQuestions(candidates, options.questionsPerQuiz);
}

/** The quizzes that can still pause the video. */
export function upcomingQuizzes(plan: readonly PlannedQuiz[]): PlannedQuiz[] {
  return plan.filter(
    (quiz) => quiz.state !== "finished" && quiz.pendingQuestionIds.length > 0,
  );
}

/**
 * The quiz whose pause point lies in `(fromSec, toSec]`, if any: the one the
 * playback just reached. Only for natural playback steps (see
 * `lib/quiz/playback.ts`).
 */
export function quizCrossed(
  plan: readonly PlannedQuiz[],
  fromSec: number,
  toSec: number,
): PlannedQuiz | null {
  return (
    upcomingQuizzes(plan).find(
      (quiz) => quiz.timeSec > fromSec && quiz.timeSec <= toSec + EPSILON,
    ) ?? null
  );
}

/** The next quiz after `afterSec`, for "Next quiz around 23:10". */
export function nextQuizAfter(
  plan: readonly PlannedQuiz[],
  afterSec: number,
): PlannedQuiz | null {
  return upcomingQuizzes(plan).find((quiz) => quiz.timeSec > afterSec) ?? null;
}
