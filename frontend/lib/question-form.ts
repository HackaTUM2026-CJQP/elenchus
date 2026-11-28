import type { QuestionOut } from "@/lib/api-client";
import { formatTimestamp, parseTimestamp } from "@/lib/format";

/** Raw string values of the question form, exactly as the inputs hold them. */
export type QuestionFormValues = {
  question_text: string;
  options: [string, string, string, string];
  correct_option_index: string;
  explanation: string;
  topic_tag: string;
  answer_timestamp: string;
  covered_start: string;
  covered_end: string;
  importance_score: string;
};

export type QuestionFormField =
  | "question_text"
  | "options"
  | "correct_option_index"
  | "explanation"
  | "topic_tag"
  | "answer_timestamp"
  | "covered_start"
  | "covered_end"
  | "importance_score";

export type ParsedQuestion = {
  question_text: string;
  options: [string, string, string, string];
  correct_option_index: number;
  explanation: string;
  topic_tag: string;
  answer_timestamp_sec: number;
  covered_start_sec: number | null;
  covered_end_sec: number | null;
  importance_score: number;
};

export const LIMITS = {
  questionText: 2000,
  option: 500,
  explanation: 3000,
  topicTag: 120,
} as const;

export const EMPTY_QUESTION_FORM: QuestionFormValues = {
  question_text: "",
  options: ["", "", "", ""],
  correct_option_index: "0",
  explanation: "",
  topic_tag: "",
  answer_timestamp: "",
  covered_start: "",
  covered_end: "",
  importance_score: "5",
};

function formatScore(score: number): string {
  return Number.isInteger(score)
    ? String(score)
    : String(Number(score.toFixed(2)));
}

export function questionToFormValues(
  question: QuestionOut,
): QuestionFormValues {
  const [a = "", b = "", c = "", d = ""] = question.options;
  return {
    question_text: question.question_text,
    options: [a, b, c, d],
    correct_option_index: String(question.correct_option_index),
    explanation: question.explanation,
    topic_tag: question.topic_tag,
    answer_timestamp: formatTimestamp(question.answer_timestamp_sec),
    covered_start: formatTimestamp(question.covered_start_sec),
    covered_end: formatTimestamp(question.covered_end_sec),
    importance_score: formatScore(question.importance_score),
  };
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export function readQuestionFormValues(formData: FormData): QuestionFormValues {
  return {
    question_text: text(formData, "question_text"),
    options: [
      text(formData, "option_0"),
      text(formData, "option_1"),
      text(formData, "option_2"),
      text(formData, "option_3"),
    ],
    correct_option_index: text(formData, "correct_option_index"),
    explanation: text(formData, "explanation"),
    topic_tag: text(formData, "topic_tag"),
    answer_timestamp: text(formData, "answer_timestamp"),
    covered_start: text(formData, "covered_start"),
    covered_end: text(formData, "covered_end"),
    importance_score: text(formData, "importance_score"),
  };
}

export type ParseResult =
  | { ok: true; question: ParsedQuestion }
  | {
      ok: false;
      fieldErrors: Partial<Record<QuestionFormField, string>>;
    };

/**
 * Validates the form with the same rules as the backend, so lecturers see
 * mistakes next to the field instead of as a generic error.
 */
export function parseQuestionForm(
  values: QuestionFormValues,
  { requireCoveredWindow }: { requireCoveredWindow: boolean },
): ParseResult {
  const errors: Partial<Record<QuestionFormField, string>> = {};

  const questionText = values.question_text.trim();
  if (questionText === "") {
    errors.question_text = "Enter the question.";
  } else if (questionText.length > LIMITS.questionText) {
    errors.question_text = `Keep the question under ${LIMITS.questionText} characters.`;
  }

  const options = values.options.map((option) => option.trim()) as [
    string,
    string,
    string,
    string,
  ];
  if (options.some((option) => option === "")) {
    errors.options = "Fill in all four answer options.";
  } else if (options.some((option) => option.length > LIMITS.option)) {
    errors.options = `Keep each option under ${LIMITS.option} characters.`;
  } else if (
    new Set(options.map((option) => option.toLocaleLowerCase())).size !== 4
  ) {
    errors.options = "The four answer options must be different.";
  }

  const correct = Number(values.correct_option_index);
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) {
    errors.correct_option_index = "Select the correct answer.";
  }

  const explanation = values.explanation.trim();
  if (explanation === "") {
    errors.explanation = "Explain the correct answer for the students.";
  } else if (explanation.length > LIMITS.explanation) {
    errors.explanation = `Keep the explanation under ${LIMITS.explanation} characters.`;
  }

  const topicTag = values.topic_tag.trim();
  if (topicTag === "") {
    errors.topic_tag = "Enter a short topic.";
  } else if (topicTag.length > LIMITS.topicTag) {
    errors.topic_tag = `Keep the topic under ${LIMITS.topicTag} characters.`;
  }

  const answer = parseTimestamp(values.answer_timestamp);
  if (answer === null) {
    errors.answer_timestamp = "Use M:SS, H:MM:SS or seconds, e.g. 12:34.";
  }

  const parseOptionalTime = (
    raw: string,
    field: "covered_start" | "covered_end",
  ): number | null => {
    if (raw.trim() === "") {
      if (requireCoveredWindow) {
        errors[field] = "Enter a time.";
      }
      return null;
    }
    const seconds = parseTimestamp(raw);
    if (seconds === null) {
      errors[field] = "Use M:SS, H:MM:SS or seconds.";
    }
    return seconds;
  };
  const coveredStart = parseOptionalTime(values.covered_start, "covered_start");
  const coveredEnd = parseOptionalTime(values.covered_end, "covered_end");
  if (
    coveredStart !== null &&
    coveredEnd !== null &&
    coveredEnd < coveredStart
  ) {
    errors.covered_end = "The end must not be before the start.";
  }

  const importance = Number(values.importance_score);
  if (
    values.importance_score.trim() === "" ||
    !Number.isFinite(importance) ||
    importance < 1 ||
    importance > 10
  ) {
    errors.importance_score = "Use a number from 1 to 10.";
  }

  if (Object.keys(errors).length > 0 || answer === null) {
    return { ok: false, fieldErrors: errors };
  }
  return {
    ok: true,
    question: {
      question_text: questionText,
      options,
      correct_option_index: correct,
      explanation,
      topic_tag: topicTag,
      answer_timestamp_sec: answer,
      covered_start_sec: coveredStart,
      covered_end_sec: coveredEnd,
      importance_score: importance,
    },
  };
}
