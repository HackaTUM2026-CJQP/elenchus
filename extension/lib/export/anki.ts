/**
 * "Export Anki deck (.tsv)": one note per asked question for Anki's text
 * import. Front: the question and its choices. Back: the correct answer,
 * the explanation and a link to the moment in the TUM Live recording that
 * explains it. Fields are HTML (every text is escaped) and never contain
 * tabs or line breaks, so no field needs quoting. The file starts with
 * Anki's header lines (separator, HTML, columns, tags, deck); Anki versions
 * without header support skip lines starting with `#`.
 */
import { formatClock, OPTION_LETTERS } from "@/lib/format";

import type { AskedQuestion } from "./asked-questions";

export const ANKI_MIME_TYPE = "text/tab-separated-values;charset=utf-8";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for HTML content and attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** Escaped text as one TSV field: line breaks become `<br>`, tabs spaces. */
export function htmlField(text: string): string {
  return escapeHtml(text.trim())
    .replace(/\r\n?|\n/g, "<br>")
    .replace(/\t/g, " ");
}

/** A header value or tag without tabs and line breaks. */
function headerValue(text: string): string {
  return text.replace(/[\t\r\n]+/g, " ").trim();
}

/** Anki tags are separated by spaces: spaces inside one become `_`. */
export function ankiTag(text: string): string {
  return headerValue(text)
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function choiceLine(index: number, option: string): string {
  return `${OPTION_LETTERS[index] ?? index + 1}) ${htmlField(option)}`;
}

export function ankiFront(item: AskedQuestion): string {
  const { question } = item;
  const choices = question.options.map((option, index) =>
    choiceLine(index, option),
  );
  return [htmlField(question.question_text), "", ...choices].join("<br>");
}

export function ankiBack(item: AskedQuestion): string {
  const { question } = item;
  const correct = question.options[question.correct_option_index] ?? "";
  const parts = [
    `<b>${choiceLine(question.correct_option_index, correct)}</b>`,
  ];
  if (question.explanation.trim()) {
    parts.push("", htmlField(question.explanation));
  }
  parts.push(
    "",
    `<a href="${escapeHtml(item.rewatchUrl)}">Rewatch on TUM Live at ${formatClock(
      item.answerPlayerSec,
    )}</a>`,
  );
  return parts.join("<br>");
}

function noteTags(item: AskedQuestion, courseSlug: string): string {
  const tags = [
    "TUM_Live",
    ankiTag(courseSlug),
    ankiTag(item.question.topic_tag),
  ];
  return [...new Set(tags.filter(Boolean))].join(" ");
}

export function buildAnkiTsv(
  items: readonly AskedQuestion[],
  deck: { courseSlug: string; lectureTitle: string },
): string {
  const deckName = headerValue(deck.lectureTitle).replaceAll("::", ":");
  const lines = [
    "#separator:tab",
    "#html:true",
    "#columns:Front\tBack\tTags",
    "#tags column:3",
    `#deck:TUM Live::${deckName || deck.courseSlug}`,
    ...items.map((item) =>
      [ankiFront(item), ankiBack(item), noteTags(item, deck.courseSlug)].join(
        "\t",
      ),
    ),
  ];
  return `${lines.join("\n")}\n`;
}
