/**
 * "Export table (.csv)": one row per asked question with every column the
 * extension knows, as RFC 4180 CSV (CRLF line breaks, fields quoted when
 * needed, quotes doubled) with a UTF-8 byte order mark so spreadsheet apps
 * read umlauts correctly.
 */
import { formatClock, OPTION_LETTERS } from "@/lib/format";

import type { AskedQuestion, AskedResult } from "./asked-questions";

export const CSV_MIME_TYPE = "text/csv;charset=utf-8";

const BOM = "﻿";

const RESULT_LABELS: Record<AskedResult, string> = {
  correct: "correct",
  wrong: "wrong",
  skipped: "skipped",
};

export const CSV_COLUMNS = [
  "Quiz",
  "Quiz paused at",
  "Question",
  "Option A",
  "Option B",
  "Option C",
  "Option D",
  "Correct option",
  "Correct answer",
  "Your option",
  "Your answer",
  "Result",
  "Rewatched before answering",
  "Retry result",
  "Retry used reworded question",
  "Explanation",
  "Topic",
  "Source",
  "Explained at",
  "Explained at (seconds)",
  "TUM Live link",
  "Answered at",
] as const;

/** A plain number such as `-1`, `+2.5` or `1e-3`. */
const NUMBER_LITERAL = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?%?$/i;

/**
 * Keeps spreadsheet apps from running a field as a formula (CSV injection):
 * text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
 * leading apostrophe, unless it is a plain number like `-1`.
 */
export function neutralizeFormula(value: string): string {
  if (/^[=+\-@\t\r]/.test(value) && !NUMBER_LITERAL.test(value)) {
    return `'${value}`;
  }
  return value;
}

/** One RFC 4180 field: quoted when it holds a comma, a quote or a line
 * break, with quotes doubled. */
export function csvField(value: string | number | boolean | null): string {
  if (value === null) {
    return "";
  }
  const text =
    typeof value === "string" ? neutralizeFormula(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvRow(
  fields: readonly (string | number | boolean | null)[],
): string {
  return fields.map(csvField).join(",");
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function letter(index: number | null): string | null {
  return index === null ? null : (OPTION_LETTERS[index] ?? String(index + 1));
}

function rowFields(item: AskedQuestion): (string | number | null)[] {
  const { question, answer, retry } = item;
  const selected = answer.skipped ? null : answer.selectedOptionIndex;
  return [
    item.quizNumber,
    formatClock(item.quizPlayerSec),
    question.question_text,
    question.options[0] ?? null,
    question.options[1] ?? null,
    question.options[2] ?? null,
    question.options[3] ?? null,
    letter(question.correct_option_index),
    question.options[question.correct_option_index] ?? null,
    letter(selected),
    selected === null ? null : (question.options[selected] ?? null),
    RESULT_LABELS[item.result],
    yesNo(answer.rewatchedBeforeAnswer),
    retry ? (retry.isCorrect ? "correct" : "wrong") : null,
    retry ? yesNo(retry.rephraseId !== null) : null,
    question.explanation,
    question.topic_tag,
    question.source === "lecturer" || question.is_verified_by_lecturer
      ? "Verified by lecturer"
      : "AI-generated",
    formatClock(item.answerPlayerSec),
    Math.floor(item.answerPlayerSec),
    item.rewatchUrl,
    new Date(answer.answeredAt).toISOString(),
  ];
}

/** The whole file: BOM, header row, one row per question, CRLF after
 * every row. */
export function buildCsv(items: readonly AskedQuestion[]): string {
  const lines = [
    csvRow(CSV_COLUMNS),
    ...items.map((i) => csvRow(rowFields(i))),
  ];
  return `${BOM}${lines.join("\r\n")}\r\n`;
}
