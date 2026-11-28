/**
 * The pieces every quiz-like card shares (the quiz in the player, retries and
 * practice in the lecture summary): answer options, the feedback note, the
 * results per question and the accuracy bar. Right is TUM blue with a check,
 * wrong TUM orange with a cross, like the accuracy colors of the lecturer
 * dashboard; a word always goes with the color.
 */
import type { ReactNode } from "react";

import { cn } from "cn";
import { Check, CircleCheck, CircleMinus, CircleX, X } from "lucide-react";

import { formatPercent } from "@/lib/format";

export type OptionState = "idle" | "correct" | "wrong" | "dim";

/** Header strip, body and footer strip of a card, as in the dashboard. */
export const CARD_HEADER =
  "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b bg-muted/60 px-4 py-2.5 @md:px-5";
export const CARD_BODY = "flex flex-col gap-4 px-4 pt-4 pb-5 @md:px-5";
export const CARD_FOOTER =
  "flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 @md:px-5";

/** The state of one option once the question is answered. */
export function optionState(
  answered: boolean,
  isCorrectOption: boolean,
  isSelected: boolean,
): OptionState {
  if (!answered) {
    return "idle";
  }
  if (isCorrectOption) {
    return "correct";
  }
  return isSelected ? "wrong" : "dim";
}

export function AnswerOption({
  letter,
  text,
  state,
  isSelected,
  lang,
  disabled,
  onClick,
}: {
  letter: string;
  text: string;
  state: OptionState;
  isSelected: boolean;
  lang?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const note =
    state === "correct"
      ? isSelected
        ? "Your answer, correct"
        : "Correct answer"
      : state === "wrong"
        ? "Your answer"
        : null;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={`${letter}: ${text}${note ? ` (${note.toLowerCase()}${state === "wrong" ? ", wrong" : ""})` : ""}`}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default @md:text-[0.9375rem]",
        state === "idle" &&
          "border-border bg-card hover:border-primary/40 hover:bg-primary/5",
        state === "correct" && "border-correct/45 bg-correct/[0.07]",
        state === "wrong" && "border-wrong/50 bg-wrong-surface",
        state === "dim" && "border-border bg-card text-muted-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold",
          (state === "idle" || state === "dim") &&
            "bg-muted text-muted-foreground",
          state === "correct" && "bg-correct text-primary-foreground",
          state === "wrong" && "bg-wrong text-white",
        )}
      >
        {state === "correct" ? (
          <Check className="size-4" strokeWidth={2.5} />
        ) : state === "wrong" ? (
          <X className="size-4" strokeWidth={2.5} />
        ) : (
          letter
        )}
      </span>
      <span lang={lang} className="min-w-0 flex-1 break-words">
        {text}
      </span>
      {note ? (
        <span
          aria-hidden="true"
          className={cn(
            "hidden shrink-0 text-xs font-medium @md:inline",
            state === "correct" ? "text-correct-ink" : "text-wrong-ink",
          )}
        >
          {note}
        </span>
      ) : null}
    </button>
  );
}

/** "Correct!" or "Not quite. …" with the explanation, after an answer. */
export function FeedbackNote({
  correct,
  correctLetter,
  explanation,
  lang,
  action,
}: {
  correct: boolean;
  correctLetter: string;
  explanation: string | null | undefined;
  lang?: string;
  /** A small control at the end of the title line (e.g. "Add reason"). */
  action?: ReactNode;
}) {
  const Icon = correct ? CircleCheck : CircleX;
  const title = (
    <p className="font-semibold">
      {correct
        ? "Correct!"
        : `Not quite. The correct answer is ${correctLetter}.`}
    </p>
  );
  return (
    <div className="flex gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
      <Icon
        aria-hidden="true"
        className={cn(
          "mt-0.5 size-4 shrink-0",
          correct ? "text-correct" : "text-wrong-ink",
        )}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {action ? (
          <div className="flex items-start justify-between gap-2">
            {title}
            {action}
          </div>
        ) : (
          title
        )}
        {explanation ? (
          <p lang={lang} className="leading-relaxed text-muted-foreground">
            {explanation}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export type ResultKind = "correct" | "wrong" | "skipped";

const RESULT_WORDS: Record<ResultKind, string> = {
  correct: "correct",
  wrong: "wrong",
  skipped: "skipped",
};

/** One line per question with a check, a cross or a dash. */
export function ResultList({
  items,
  lang,
}: {
  items: { key: string; text: string; result: ResultKind | null }[];
  lang?: string;
}) {
  return (
    <ol
      aria-label="Results per question"
      className="divide-y overflow-hidden rounded-lg border"
    >
      {items.map((item, index) => {
        const result = item.result ?? "skipped";
        const Icon =
          result === "correct" ? Check : result === "wrong" ? X : CircleMinus;
        return (
          <li
            key={item.key}
            className="flex items-center gap-3 px-3 py-2 text-sm"
          >
            <Icon
              aria-hidden="true"
              strokeWidth={result === "skipped" ? 2 : 2.5}
              className={cn(
                "size-4 shrink-0",
                result === "correct" && "text-correct",
                result === "wrong" && "text-wrong-ink",
                result === "skipped" && "text-muted-foreground",
              )}
            />
            <span className="sr-only">
              Question {index + 1}, {RESULT_WORDS[result]}:
            </span>
            <span lang={lang} className="min-w-0 truncate">
              {item.text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Below 45 % TUM orange, up to 70 % light TUM blue, from 70 % TUM blue. */
function accuracyFill(fraction: number): string {
  if (fraction < 0.45) {
    return "bg-wrong";
  }
  return fraction < 0.7 ? "bg-mixed" : "bg-correct";
}

/** A short bar plus the percentage, like the dashboard's accuracy meter. */
export function AccuracyMeter({
  fraction,
  className,
  barClassName = "w-24",
}: {
  fraction: number;
  className?: string;
  barClassName?: string;
}) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-1.5 overflow-hidden rounded-full bg-muted",
          barClassName,
        )}
      >
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            accuracyFill(fraction),
          )}
          style={{ width: `${Math.max(fraction * 100, 4)}%` }}
        />
      </span>
      <span className="text-sm font-medium tabular-nums">
        {formatPercent(fraction)}
      </span>
    </span>
  );
}
