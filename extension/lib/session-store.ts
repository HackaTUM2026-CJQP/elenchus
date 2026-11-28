/**
 * The student's progress on one lecture: which quiz blocks were asked, the
 * first answer to every question and the retries from the lecture summary.
 * It stays in `browser.storage.local` (never sent anywhere), so finished
 * quizzes stay finished when the student leaves the tab and comes back.
 *
 * One storage key per lecture: `local:lecture-session:<tum_stream_id>`.
 */

import type { FeedbackCreate, RephraseOut } from "@/lib/api-client";

export const SESSION_VERSION = 1;

export interface AnswerRecord {
  questionId: string;
  /** The quiz block the question was asked in. */
  blockId: string;
  /** Index into the question's stored options (not the shuffled display
   * order); null when skipped. */
  selectedOptionIndex: number | null;
  isCorrect: boolean;
  skipped: boolean;
  rewatchedBeforeAnswer: boolean;
  /** Epoch milliseconds. */
  answeredAt: number;
}

export type QuizBlockStatus = "in_progress" | "finished";

export interface QuizBlockRecord {
  /** Stable per lecture, e.g. `slot-<break slot id>`. */
  id: string;
  breakSlotId: number | null;
  /** Recording second at which the video paused for this block. */
  triggerTimeSec: number;
  /** In the order they are asked. */
  questionIds: string[];
  status: QuizBlockStatus;
  startedAt: number;
  finishedAt: number | null;
}

/** The latest result of retrying a question from the lecture summary. */
export interface RetryRecord {
  questionId: string;
  /** The rephrased variant that was asked, if any. */
  rephraseId: string | null;
  selectedOptionIndex: number | null;
  isCorrect: boolean;
  answeredAt: number;
}

export interface QuestionFeedbackRecord {
  questionId: string;
  vote: FeedbackCreate["vote"];
  reason: NonNullable<FeedbackCreate["reason"]> | null;
  comment: string | null;
  updatedAt: number;
}

export interface LectureSession {
  version: typeof SESSION_VERSION;
  tumStreamId: number;
  /** In the order they were asked. */
  blocks: QuizBlockRecord[];
  /** First answer per question ID; later answers never replace it. */
  answers: Record<string, AnswerRecord>;
  retries: Record<string, RetryRecord>;
  /** Freshly worded variants of wrongly answered questions, requested from
   * the backend right after the wrong answer, for "Retry mistakes". */
  rephrases: Record<string, RephraseOut>;
  /** Student's optional thumbs-up / thumbs-down feedback per question ID. */
  feedback: Record<string, QuestionFeedbackRecord>;
  /** When the end-of-lecture summary opened by itself, so it does so once. */
  summaryShownAt: number | null;
  updatedAt: number;
}

export interface LectureScore {
  /** Questions answered or skipped. */
  asked: number;
  answered: number;
  correct: number;
  skipped: number;
  /** correct / answered, null without answers (skips don't count). */
  accuracy: number | null;
}

export interface BlockScore extends LectureScore {
  block: QuizBlockRecord;
}

function sessionKey(tumStreamId: number) {
  return `local:lecture-session:${tumStreamId}` as const;
}

export function emptyLectureSession(tumStreamId: number): LectureSession {
  return {
    version: SESSION_VERSION,
    tumStreamId,
    blocks: [],
    answers: {},
    retries: {},
    rephrases: {},
    feedback: {},
    summaryShownAt: null,
    updatedAt: 0,
  };
}

function normalizeSession(tumStreamId: number, raw: unknown): LectureSession {
  if (
    typeof raw !== "object" ||
    raw === null ||
    (raw as { version?: unknown }).version !== SESSION_VERSION
  ) {
    return emptyLectureSession(tumStreamId);
  }
  const value = raw as Partial<LectureSession>;
  return {
    version: SESSION_VERSION,
    tumStreamId,
    blocks: Array.isArray(value.blocks) ? value.blocks : [],
    answers:
      typeof value.answers === "object" && value.answers ? value.answers : {},
    retries:
      typeof value.retries === "object" && value.retries ? value.retries : {},
    rephrases:
      typeof value.rephrases === "object" && value.rephrases
        ? value.rephrases
        : {},
    feedback:
      typeof value.feedback === "object" && value.feedback
        ? value.feedback
        : {},
    summaryShownAt:
      typeof value.summaryShownAt === "number" ? value.summaryShownAt : null,
    updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
  };
}

export async function getLectureSession(
  tumStreamId: number,
): Promise<LectureSession> {
  return normalizeSession(
    tumStreamId,
    await storage.getItem<LectureSession>(sessionKey(tumStreamId)),
  );
}

// Writes per lecture run one after another within a page.
const writeQueues = new Map<number, Promise<unknown>>();

/**
 * Reads, changes and saves a lecture's session in one step. `change` gets a
 * copy it may modify in place or replace; returns the saved session.
 */
export function updateLectureSession(
  tumStreamId: number,
  change: (session: LectureSession) => LectureSession | void,
): Promise<LectureSession> {
  const previous = writeQueues.get(tumStreamId) ?? Promise.resolve();
  const next = previous.then(async () => {
    const current = structuredClone(await getLectureSession(tumStreamId));
    const updated = change(current) ?? current;
    updated.updatedAt = Date.now();
    await storage.setItem(sessionKey(tumStreamId), updated);
    return updated;
  });
  writeQueues.set(
    tumStreamId,
    next.catch(() => undefined),
  );
  return next;
}

/** Records that a quiz block started. Starting a known block again keeps
 * the stored one. */
export function startQuizBlock(
  tumStreamId: number,
  block: Pick<
    QuizBlockRecord,
    "id" | "breakSlotId" | "triggerTimeSec" | "questionIds"
  >,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    if (!session.blocks.some((existing) => existing.id === block.id)) {
      session.blocks.push({
        ...block,
        questionIds: [...block.questionIds],
        status: "in_progress",
        startedAt: Date.now(),
        finishedAt: null,
      });
    }
  });
}

export function finishQuizBlock(
  tumStreamId: number,
  blockId: string,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    const block = session.blocks.find((existing) => existing.id === blockId);
    if (block && block.status !== "finished") {
      block.status = "finished";
      block.finishedAt = Date.now();
    }
  });
}

/**
 * Stores the student's answer to a question unless one exists already.
 * `isFirstAnswer` tells whether this was the first, the only attempt that
 * may be shared with the lecturer's anonymous stats.
 */
export async function recordAnswer(
  tumStreamId: number,
  answer: Omit<AnswerRecord, "answeredAt">,
): Promise<{ session: LectureSession; isFirstAnswer: boolean }> {
  let isFirstAnswer = false;
  const session = await updateLectureSession(tumStreamId, (draft) => {
    if (!(answer.questionId in draft.answers)) {
      draft.answers[answer.questionId] = { ...answer, answeredAt: Date.now() };
      isFirstAnswer = true;
    }
  });
  return { session, isFirstAnswer };
}

export function recordRetry(
  tumStreamId: number,
  retry: Omit<RetryRecord, "answeredAt">,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    session.retries[retry.questionId] = { ...retry, answeredAt: Date.now() };
  });
}

/** Keeps the rephrased variant of a question for the lecture summary's
 * "Retry mistakes"; a newer variant replaces an older one. */
export function storeRephrase(
  tumStreamId: number,
  rephrase: RephraseOut,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    session.rephrases[rephrase.question_id] = rephrase;
  });
}

export function recordQuestionFeedback(
  tumStreamId: number,
  feedback: Omit<QuestionFeedbackRecord, "updatedAt">,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    session.feedback[feedback.questionId] = {
      ...feedback,
      updatedAt: Date.now(),
    };
  });
}

export function clearQuestionFeedback(
  tumStreamId: number,
  questionId: string,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    delete session.feedback[questionId];
  });
}

export function markSummaryShown(tumStreamId: number): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => {
    session.summaryShownAt ??= Date.now();
  });
}

/**
 * Starts the lecture's quizzes over: forgets the quiz blocks, the answers,
 * the retries, the rephrased variants (so "Retry mistakes" words a mistake
 * freshly again) and that the summary opened, so every quiz pauses the video
 * again and the summary opens again at the end. Keeps only the question
 * feedback: the lecturer still has those votes, which are taken back one by
 * one. The lecturer's anonymous stats keep only an install's first answer,
 * so answering again doesn't count twice.
 */
export function resetQuizProgress(
  tumStreamId: number,
): Promise<LectureSession> {
  return updateLectureSession(tumStreamId, (session) => ({
    ...emptyLectureSession(tumStreamId),
    feedback: session.feedback,
  }));
}

/** Forgets all progress on a lecture. */
export async function clearLectureSession(tumStreamId: number): Promise<void> {
  await storage.removeItem(sessionKey(tumStreamId));
}

/** Calls `callback` after every change to the lecture's session, from any
 * tab. Returns a function that stops watching. */
export function watchLectureSession(
  tumStreamId: number,
  callback: (session: LectureSession) => void,
): () => void {
  return storage.watch<LectureSession>(sessionKey(tumStreamId), (value) =>
    callback(normalizeSession(tumStreamId, value)),
  );
}

function scoreOf(answers: AnswerRecord[]): LectureScore {
  const skipped = answers.filter((answer) => answer.skipped).length;
  const answered = answers.length - skipped;
  const correct = answers.filter(
    (answer) => !answer.skipped && answer.isCorrect,
  ).length;
  return {
    asked: answers.length,
    answered,
    correct,
    skipped,
    accuracy: answered > 0 ? correct / answered : null,
  };
}

/** The lecture score from first answers ("7 of 9 correct · 78%"). */
export function computeLectureScore(session: LectureSession): LectureScore {
  return scoreOf(Object.values(session.answers));
}

/** One score per quiz block, in the order the blocks were asked. */
export function computeBlockScores(session: LectureSession): BlockScore[] {
  return session.blocks.map((block) => ({
    block,
    ...scoreOf(
      block.questionIds.flatMap((id) => {
        const answer = session.answers[id];
        return answer ? [answer] : [];
      }),
    ),
  }));
}

/** How a quiz block went, from the first answers to its questions. */
export type BlockOutcome =
  /** No question answered wrongly, at least one correctly. */
  | "correct"
  /** At least one question answered wrongly. */
  | "mistakes"
  /** Only skipped (skips are not mistakes). */
  | "skipped";

export function blockOutcome(
  session: LectureSession,
  questionIds: readonly string[],
): BlockOutcome {
  const score = scoreOf(
    questionIds.flatMap((id) => {
      const answer = session.answers[id];
      return answer ? [answer] : [];
    }),
  );
  if (score.correct < score.answered) {
    return "mistakes";
  }
  return score.correct > 0 ? "correct" : "skipped";
}

export function isBlockFinished(
  session: LectureSession,
  blockId: string,
): boolean {
  return session.blocks.some(
    (block) => block.id === blockId && block.status === "finished",
  );
}

/** Question IDs answered wrongly or skipped: what "Retry mistakes" asks. */
export function mistakeQuestionIds(session: LectureSession): string[] {
  return Object.values(session.answers)
    .filter((answer) => answer.skipped || !answer.isCorrect)
    .map((answer) => answer.questionId);
}
