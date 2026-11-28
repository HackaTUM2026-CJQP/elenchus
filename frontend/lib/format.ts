import type { FeedbackReasonCount } from "@/lib/api-client";

const TUM_LIVE_ORIGIN = "https://live.rbg.tum.de";

const FEEDBACK_REASON_LABELS: Record<FeedbackReasonCount["reason"], string> = {
  unclear_wording: "Unclear wording",
  wrong_or_ambiguous: "Wrong or ambiguous",
  off_topic: "Off-topic",
  too_easy: "Too easy",
  other: "Other",
};

export function feedbackReasonLabel(
  reason: FeedbackReasonCount["reason"],
): string {
  return FEEDBACK_REASON_LABELS[reason];
}

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

/** Formats seconds into the recording as `M:SS` or `H:MM:SS`. */
export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

/**
 * Parses `H:MM:SS`, `M:SS` or plain seconds (`754`, `754.5`) into seconds.
 * Returns null for anything else.
 */
export function parseTimestamp(input: string): number | null {
  const value = input.trim();
  if (value === "") {
    return null;
  }
  if (/^\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/.exec(value);
  if (!match) {
    return null;
  }
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (seconds >= 60 || (match[1] !== undefined && minutes >= 60)) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

/** Formats a fraction (0..1) as a whole percentage, or an em dash for null. */
export function formatPercent(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || Number.isNaN(fraction)) {
    return "—";
  }
  return `${Math.round(fraction * 100)}%`;
}

/** Link that opens the TUM Live recording at the given second. */
export function tumLiveUrl(
  courseSlug: string,
  tumStreamId: number,
  seconds?: number,
): string {
  const base = `${TUM_LIVE_ORIGIN}/w/${encodeURIComponent(courseSlug)}/${tumStreamId}`;
  if (seconds === undefined) {
    return base;
  }
  return `${base}?t=${Math.max(0, Math.floor(seconds))}`;
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "Europe/Berlin",
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});

export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormatter.format(date);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormatter.format(date);
}

/**
 * Topic tags come from the AI in any case ("softmax as soft max"). Shows them
 * in sentence case and keeps acronyms such as "ReLU" or "L2" as they are.
 */
export function humanizeTopic(tag: string): string {
  const text = tag.replace(/[_\s]+/g, " ").trim();
  const firstWord = text.split(" ", 1)[0] ?? "";
  // "iLab1" or "ReLU" already have deliberate casing.
  if (firstWord !== firstWord.toLocaleLowerCase()) {
    return text;
  }
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** "WiSe 2026" or "SoSe 2026", or null when the course has no term. */
export function formatTerm(course: {
  term: string | null;
  year: number | null;
}): string | null {
  if (!course.term || !course.year) {
    return null;
  }
  return `${course.term === "W" ? "WiSe" : "SoSe"} ${course.year}`;
}

export function pluralize(count: number, singular: string, plural?: string) {
  return `${count} ${count === 1 ? singular : (plural ?? `${singular}s`)}`;
}
