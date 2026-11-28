"use server";

import { refresh } from "next/cache";

import type { QuestionOut, QuestionUpdate } from "@/lib/api-client";
import { api, READ_TIMEOUT_MS, settle } from "@/lib/backend";
import {
  parseQuestionForm,
  readQuestionFormValues,
  type QuestionFormField,
  type QuestionFormValues,
} from "@/lib/question-form";

export type ActionResult = { ok: true } | { ok: false; message: string };

export type QuestionFlags = Pick<
  QuestionUpdate,
  "is_verified_by_lecturer" | "is_pinned_mandatory" | "is_active"
>;

export type QuestionFormState =
  | { status: "idle" }
  | { status: "success"; unchanged: boolean }
  | {
      status: "error";
      message: string;
      fieldErrors: Partial<Record<QuestionFormField, string>>;
    };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function writeOptions() {
  return { signal: AbortSignal.timeout(READ_TIMEOUT_MS) };
}

function isQuestionId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** Verify, pin as mandatory, or enable/disable a question. */
export async function updateQuestionFlags(
  questionId: string,
  flags: QuestionFlags,
): Promise<ActionResult> {
  if (!isQuestionId(questionId)) {
    return { ok: false, message: "Unknown question." };
  }
  const patch: QuestionUpdate = {};
  for (const key of [
    "is_verified_by_lecturer",
    "is_pinned_mandatory",
    "is_active",
  ] as const) {
    const value = flags[key];
    if (typeof value === "boolean") {
      patch[key] = value;
    }
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, message: "Nothing to change." };
  }
  const result = await settle<QuestionOut>(
    api.questions.updateQuestion(
      { question_id: questionId, questionUpdate: patch },
      writeOptions(),
    ),
  );
  refresh();
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export async function deleteQuestion(
  questionId: string,
): Promise<ActionResult> {
  if (!isQuestionId(questionId)) {
    return { ok: false, message: "Unknown question." };
  }
  const result = await settle<unknown>(
    api.questions.deleteQuestion({ question_id: questionId }, writeOptions()),
  );
  refresh();
  if (!result.ok && result.status !== 404) {
    return { ok: false, message: result.message };
  }
  return { ok: true };
}

const ORIGINAL_STRING_FIELDS = [
  "question_text",
  "correct_option_index",
  "explanation",
  "topic_tag",
  "answer_timestamp",
  "covered_start",
  "covered_end",
  "importance_score",
] as const;

function parseOriginal(
  raw: FormDataEntryValue | null,
): QuestionFormValues | null {
  if (typeof raw !== "string") {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") {
      return null;
    }
    const record = value as Record<string, unknown>;
    const stringFields = ORIGINAL_STRING_FIELDS.every(
      (key) => typeof record[key] === "string",
    );
    const options =
      Array.isArray(record.options) &&
      record.options.length === 4 &&
      record.options.every((option) => typeof option === "string");
    return stringFields && options ? (record as QuestionFormValues) : null;
  } catch {
    return null;
  }
}

/**
 * Creates a lecturer question or saves edits to an existing one. Edits send
 * only the fields that changed: the backend drops cached rephrasings whenever
 * text, options or the answer are part of the update.
 */
export async function saveQuestion(
  _previous: QuestionFormState,
  formData: FormData,
): Promise<QuestionFormState> {
  const mode = formData.get("mode");
  const values = readQuestionFormValues(formData);
  const parsed = parseQuestionForm(values, {
    requireCoveredWindow: mode === "edit",
  });
  if (!parsed.ok) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: parsed.fieldErrors,
    };
  }
  const question = parsed.question;

  if (mode === "create") {
    const tumStreamId = Number(formData.get("tum_stream_id"));
    if (!Number.isSafeInteger(tumStreamId) || tumStreamId <= 0) {
      return { status: "error", message: "Unknown lecture.", fieldErrors: {} };
    }
    const result = await settle<QuestionOut>(
      api.questions.createLectureQuestion(
        {
          tum_stream_id: tumStreamId,
          questionCreate: {
            question_text: question.question_text,
            options: question.options,
            correct_option_index: question.correct_option_index,
            explanation: question.explanation,
            topic_tag: question.topic_tag,
            answer_timestamp_sec: question.answer_timestamp_sec,
            covered_start_sec: question.covered_start_sec,
            covered_end_sec: question.covered_end_sec,
            importance_score: question.importance_score,
            is_pinned_mandatory: formData.get("is_pinned_mandatory") === "on",
          },
        },
        writeOptions(),
      ),
    );
    if (!result.ok) {
      return { status: "error", message: result.message, fieldErrors: {} };
    }
    refresh();
    return { status: "success", unchanged: false };
  }

  if (mode !== "edit") {
    return { status: "error", message: "Unknown form.", fieldErrors: {} };
  }
  const questionId = formData.get("question_id");
  if (!isQuestionId(questionId)) {
    return { status: "error", message: "Unknown question.", fieldErrors: {} };
  }
  const original = parseOriginal(formData.get("original"));
  if (!original) {
    return {
      status: "error",
      message: "Reload the page and try again.",
      fieldErrors: {},
    };
  }

  const patch: QuestionUpdate = {};
  if (values.question_text.trim() !== original.question_text.trim()) {
    patch.question_text = question.question_text;
  }
  if (
    values.options.some(
      (option, i) => option.trim() !== original.options[i]?.trim(),
    )
  ) {
    patch.options = question.options;
  }
  if (values.correct_option_index !== original.correct_option_index) {
    patch.correct_option_index = question.correct_option_index;
  }
  if (values.explanation.trim() !== original.explanation.trim()) {
    patch.explanation = question.explanation;
  }
  if (values.topic_tag.trim() !== original.topic_tag.trim()) {
    patch.topic_tag = question.topic_tag;
  }
  if (values.answer_timestamp.trim() !== original.answer_timestamp.trim()) {
    patch.answer_timestamp_sec = question.answer_timestamp_sec;
  }
  if (
    values.covered_start.trim() !== original.covered_start.trim() ||
    values.covered_end.trim() !== original.covered_end.trim()
  ) {
    patch.covered_start_sec = question.covered_start_sec;
    patch.covered_end_sec = question.covered_end_sec;
  }
  if (values.importance_score.trim() !== original.importance_score.trim()) {
    patch.importance_score = question.importance_score;
  }
  if (Object.keys(patch).length === 0) {
    return { status: "success", unchanged: true };
  }

  const result = await settle<QuestionOut>(
    api.questions.updateQuestion(
      { question_id: questionId, questionUpdate: patch },
      writeOptions(),
    ),
  );
  if (!result.ok) {
    return { status: "error", message: result.message, fieldErrors: {} };
  }
  refresh();
  return { status: "success", unchanged: false };
}
