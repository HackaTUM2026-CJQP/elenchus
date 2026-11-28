/**
 * The questions a student was asked on one lecture, in the order they were
 * asked, joined with the student's first answer and latest retry. The
 * lecture summary's review and both exports read this list.
 */
import type { QuestionOut } from "@/lib/api-client";
import type {
  AnswerRecord,
  LectureSession,
  RetryRecord,
} from "@/lib/session-store";
import { recordingUrl, type RecordingRef } from "@/lib/tum-live";

/** The fields of a lecture question the review and the exports show. */
export type AskedQuestionContent = Pick<
  QuestionOut,
  | "id"
  | "question_text"
  | "options"
  | "correct_option_index"
  | "explanation"
  | "answer_timestamp_sec"
  | "covered_start_sec"
  | "covered_end_sec"
  | "topic_tag"
  | "source"
  | "is_verified_by_lecturer"
>;

export type AskedResult = "correct" | "wrong" | "skipped";

export type ExportFilter =
  /** Every question the student answered or skipped. */
  | "all"
  /** Only wrongly answered and skipped questions. */
  | "mistakes";

export interface AskedQuestion {
  question: AskedQuestionContent;
  answer: AnswerRecord;
  result: AskedResult;
  retry: RetryRecord | null;
  /** 1-based number of the quiz block among the blocks with answers. */
  quizNumber: number;
  /** Player second at which the video paused for that quiz. */
  quizPlayerSec: number;
  /** Player second where the lecture explains the answer. */
  answerPlayerSec: number;
  /** TUM Live link to {@link answerPlayerSec}. */
  rewatchUrl: string;
}

export interface AskedQuestions {
  items: AskedQuestion[];
  /** Answered questions the lecture no longer has (deleted or hidden by
   * the lecturer), left out of `items`. */
  unavailable: number;
}

export function resultOf(answer: AnswerRecord): AskedResult {
  if (answer.skipped) {
    return "skipped";
  }
  return answer.isCorrect ? "correct" : "wrong";
}

export function isMistake(result: AskedResult): boolean {
  return result !== "correct";
}

/** Player time = recording time − start offset, never negative. */
export function toPlayerSec(recordingSec: number, startOffsetSec: number) {
  return Math.max(0, recordingSec - startOffsetSec);
}

/**
 * Every question with a stored answer, block by block in the order the
 * blocks were asked (answers without a known block come last, oldest
 * first). `filter: "mistakes"` keeps wrong and skipped ones.
 */
export function collectAskedQuestions(params: {
  session: LectureSession;
  questions: readonly AskedQuestionContent[];
  recording: RecordingRef;
  startOffsetSec: number;
  filter?: ExportFilter;
}): AskedQuestions {
  const { session, recording, startOffsetSec, filter = "all" } = params;
  const byId = new Map(params.questions.map((q) => [q.id, q]));
  const items: AskedQuestion[] = [];
  const seen = new Set<string>();
  let unavailable = 0;

  const add = (
    answer: AnswerRecord,
    quizNumber: number,
    quizRecordingSec: number,
  ) => {
    seen.add(answer.questionId);
    const question = byId.get(answer.questionId);
    if (!question) {
      unavailable += 1;
      return;
    }
    const result = resultOf(answer);
    if (filter === "mistakes" && !isMistake(result)) {
      return;
    }
    const answerPlayerSec = toPlayerSec(
      question.answer_timestamp_sec,
      startOffsetSec,
    );
    items.push({
      question,
      answer,
      result,
      retry: session.retries[answer.questionId] ?? null,
      quizNumber,
      quizPlayerSec: toPlayerSec(quizRecordingSec, startOffsetSec),
      answerPlayerSec,
      rewatchUrl: recordingUrl(recording, answerPlayerSec),
    });
  };

  let quizNumber = 0;
  for (const block of session.blocks) {
    const answers = block.questionIds.flatMap((id) => {
      const answer = session.answers[id];
      return answer && !seen.has(id) ? [answer] : [];
    });
    if (answers.length === 0) {
      continue;
    }
    quizNumber += 1;
    for (const answer of answers) {
      add(answer, quizNumber, block.triggerTimeSec);
    }
  }

  const orphans = Object.values(session.answers)
    .filter((answer) => !seen.has(answer.questionId))
    .sort((a, b) => a.answeredAt - b.answeredAt);
  if (orphans.length > 0) {
    quizNumber += 1;
    for (const answer of orphans) {
      const question = byId.get(answer.questionId);
      add(answer, quizNumber, question?.answer_timestamp_sec ?? 0);
    }
  }

  return { items, unavailable };
}
