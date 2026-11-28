/** Builders for the quiz unit tests. */
import type { BreakSlotOut, QuestionOut } from "@/lib/api-client";
import type { QuizBlockRecord } from "@/lib/session-store";

export function slot(
  id: number,
  timestampSec: number,
  qualityScore = 0.8,
): BreakSlotOut {
  return {
    id,
    timestamp_sec: timestampSec,
    quality_score: qualityScore,
    reason: null,
  };
}

export function question(
  id: string,
  answerTimestampSec: number,
  overrides: Partial<QuestionOut> = {},
): QuestionOut {
  return {
    id,
    lecture_id: "00000000-0000-4000-8000-000000000000",
    tum_stream_id: 1,
    covered_start_sec: Math.max(0, answerTimestampSec - 120),
    covered_end_sec: answerTimestampSec,
    answer_timestamp_sec: answerTimestampSec,
    topic_tag: "topic",
    question_text: `Question ${id}?`,
    options: ["A", "B", "C", "D"],
    correct_option_index: 0,
    explanation: "Because.",
    importance_score: 5,
    source: "ai",
    is_verified_by_lecturer: false,
    is_pinned_mandatory: false,
    is_active: true,
    created_at: "2026-11-28T00:00:00Z",
    updated_at: "2026-11-28T00:00:00Z",
    ...overrides,
  };
}

export function block(
  id: string,
  triggerTimeSec: number,
  questionIds: string[],
  status: QuizBlockRecord["status"] = "finished",
  breakSlotId: number | null = null,
): QuizBlockRecord {
  return {
    id,
    breakSlotId,
    triggerTimeSec,
    questionIds,
    status,
    startedAt: 0,
    finishedAt: status === "finished" ? 1 : null,
  };
}

/** Slots every `stepSec` from `fromSec` through `toSec`, IDs from 1. */
export function slotGrid(
  fromSec: number,
  toSec: number,
  stepSec: number,
): BreakSlotOut[] {
  const slots: BreakSlotOut[] = [];
  for (let t = fromSec, id = 1; t <= toSec; t += stepSec, id += 1) {
    slots.push(slot(id, t));
  }
  return slots;
}

/** One question every `stepSec` from `fromSec` through `toSec`, named
 * `q<seconds>`. */
export function questionGrid(
  fromSec: number,
  toSec: number,
  stepSec: number,
): QuestionOut[] {
  const questions: QuestionOut[] = [];
  for (let t = fromSec; t <= toSec; t += stepSec) {
    questions.push(question(`q${t}`, t));
  }
  return questions;
}
