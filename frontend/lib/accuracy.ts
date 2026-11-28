import type { QuestionWithStats } from "@/lib/api-client";

/** Questions below this accuracy are flagged as topics needing attention. */
export const NEEDS_ATTENTION_THRESHOLD = 0.45;
/** From this accuracy on, students understood the question well. */
export const SOLID_THRESHOLD = 0.7;
/** The backend flags a question only once it has this many answers. */
export const NEEDS_ATTENTION_MIN_ANSWERS = 3;

export type AccuracyBand = "weak" | "mixed" | "solid";

/**
 * The one accuracy scale of the dashboard: TUM orange below 45 %, light TUM
 * blue up to 70 %, TUM blue from 70 %. The fill classes always sit next to the
 * percentage, so color is never the only cue.
 */
export const ACCURACY_BANDS: Record<
  AccuracyBand,
  { label: string; range: string; fill: string }
> = {
  weak: { label: "To revisit", range: "Below 45%", fill: "bg-accuracy-weak" },
  mixed: {
    label: "Partly understood",
    range: "45–70%",
    fill: "bg-accuracy-mixed",
  },
  solid: {
    label: "Understood",
    range: "70% or more",
    fill: "bg-accuracy-solid",
  },
};

export function accuracyBand(
  fraction: number | null | undefined,
): AccuracyBand | null {
  if (fraction === null || fraction === undefined || Number.isNaN(fraction)) {
    return null;
  }
  if (fraction < NEEDS_ATTENTION_THRESHOLD) {
    return "weak";
  }
  return fraction < SOLID_THRESHOLD ? "mixed" : "solid";
}

/** Answers that count for the accuracy: attempts minus skips. */
export function answeredCount(question: Pick<QuestionWithStats, "stats">) {
  return Math.max(0, question.stats.attempts - question.stats.skipped);
}

/** Same rule as the backend's `needs_attention` list. */
export function needsAttention(
  question: Pick<QuestionWithStats, "stats" | "is_active">,
): boolean {
  const accuracy = question.stats.accuracy;
  return (
    question.is_active &&
    accuracy !== null &&
    accuracy < NEEDS_ATTENTION_THRESHOLD &&
    answeredCount(question) >= NEEDS_ATTENTION_MIN_ANSWERS
  );
}

/** The wrong option most students picked, if one clearly stands out. */
export function mostChosenWrong(
  choiceCounts: number[],
  correctOptionIndex: number,
): number | null {
  let best: number | null = null;
  let tie = false;
  for (let index = 0; index < choiceCounts.length; index++) {
    const count = choiceCounts[index];
    if (index === correctOptionIndex || count === 0) {
      continue;
    }
    if (best === null || count > choiceCounts[best]) {
      best = index;
      tie = false;
    } else if (count === choiceCounts[best]) {
      tie = true;
    }
  }
  return tie ? null : best;
}
