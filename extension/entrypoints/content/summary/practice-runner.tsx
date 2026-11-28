/**
 * Answers a round of practice questions inside the lecture summary: the
 * retries of "Retry mistakes" and the new questions of "Practice weak
 * areas". One question at a time with instant feedback, like the quiz
 * card, then the round's score.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { cn } from "cn";
import {
  ArrowRight,
  CircleCheck,
  CircleX,
  LoaderCircle,
  RotateCcw,
} from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatClock, OPTION_LETTERS } from "@/lib/format";

import { isOwnEnterTarget, isPlainKey } from "../dialog-keys";
import { answerPracticeItem, type PracticeItem } from "./model";

/** A question of the round, or a placeholder while it is being prepared. */
export type RoundEntry =
  | { status: "ready"; item: PracticeItem }
  | {
      status: "loading";
      key: string;
      label: string;
      /** Shows something else right away instead of waiting. */
      fallback?: { label: string; run: () => void };
    };

export interface PracticeOutcome {
  selectedOptionIndex: number;
  isCorrect: boolean;
}

const OPTION_KEYS: Record<string, number> = {
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  a: 0,
  b: 1,
  c: 2,
  d: 3,
};

export function PracticeRunner({
  entries,
  language,
  startOffsetSec,
  focusKey,
  onAnswer,
  onRewatch,
  finishedActions,
}: {
  entries: readonly RoundEntry[];
  /** The lecture's language, for the generated texts. */
  language: string | undefined;
  startOffsetSec: number;
  focusKey: number;
  /** Called once per answered question. */
  onAnswer?: (item: PracticeItem, outcome: PracticeOutcome) => void;
  onRewatch: (recordingSec: number) => void;
  /** Buttons under the round's score. */
  finishedActions: ReactNode;
}) {
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<
    Record<string, PracticeOutcome | undefined>
  >({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const finished = index >= entries.length;
  const entry = finished ? null : entries[index];
  const item = entry?.status === "ready" ? entry.item : null;
  const outcome = item ? outcomes[item.key] : undefined;

  useEffect(() => {
    if (outcome) {
      nextRef.current?.focus({ preventScroll: true });
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [outcome, focusKey, index, item?.key]);

  if (finished) {
    const results = entries.flatMap((e) =>
      e.status === "ready" && outcomes[e.item.key]
        ? [outcomes[e.item.key]!]
        : [],
    );
    const correct = results.filter((r) => r.isCorrect).length;
    return (
      <div className="flex flex-col gap-3">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold tabular-nums outline-none"
        >
          {correct} of {results.length} correct
        </h3>
        <ol className="flex flex-wrap gap-2" aria-label="Results per question">
          {results.map((result, i) => (
            <li
              key={i}
              className={cn(
                "size-3 rounded-full",
                result.isCorrect ? "bg-emerald-600" : "bg-red-600",
              )}
              title={`Question ${i + 1}: ${result.isCorrect ? "correct" : "wrong"}`}
            >
              <span className="sr-only">
                Question {i + 1}: {result.isCorrect ? "correct" : "wrong"}
              </span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap justify-end gap-2">
          {finishedActions}
        </div>
      </div>
    );
  }

  function choose(displayIndex: number) {
    if (!item || outcome) {
      return;
    }
    const result = answerPracticeItem(item, displayIndex);
    if (!result) {
      return;
    }
    setOutcomes((current) => ({ ...current, [item.key]: result }));
    onAnswer?.(item, result);
  }

  function next() {
    setIndex((current) => current + 1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!isPlainKey(event)) {
      return;
    }
    if (event.key === "Enter" && outcome && !isOwnEnterTarget(event.target)) {
      event.preventDefault();
      next();
      return;
    }
    const displayIndex = OPTION_KEYS[event.key.toLowerCase()];
    if (
      item &&
      !outcome &&
      displayIndex !== undefined &&
      displayIndex < item.order.length &&
      !(event.target instanceof HTMLInputElement)
    ) {
      event.preventDefault();
      choose(displayIndex);
    }
  }

  const isLast = index === entries.length - 1;
  const correctDisplay = item
    ? item.order.indexOf(item.correctOptionIndex)
    : -1;

  return (
    <div className="flex flex-col gap-3" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Question {index + 1} of {entries.length}
        </p>
        {item?.note ? (
          <span
            lang={item.questionId === null ? language : undefined}
            className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
          >
            {item.note}
          </span>
        ) : null}
      </div>

      {entry?.status === "loading" ? (
        <p
          ref={headingRef}
          tabIndex={-1}
          role="status"
          className="flex items-center gap-2 py-6 text-sm text-muted-foreground outline-none"
        >
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          {entry.label}
        </p>
      ) : null}
      {entry?.status === "loading" && entry.fallback ? (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={entry.fallback.run}
            className="focus-visible:ring-ring/60"
          >
            {entry.fallback.label}
          </Button>
        </div>
      ) : null}

      {item ? (
        <>
          <h3
            ref={headingRef}
            tabIndex={-1}
            lang={language}
            className="text-base leading-snug font-semibold outline-none @md:text-lg"
          >
            {item.text}
          </h3>
          <div role="group" aria-label="Answer options" className="grid gap-2">
            {item.order.map((optionIndex, displayIndex) => {
              const text = item.options[optionIndex] ?? "";
              const letter = OPTION_LETTERS[displayIndex] ?? "";
              const isCorrectOption = optionIndex === item.correctOptionIndex;
              const isSelected = outcome?.selectedOptionIndex === optionIndex;
              let state: "idle" | "correct" | "wrong" | "dim" = "idle";
              if (outcome) {
                state = isCorrectOption
                  ? "correct"
                  : isSelected
                    ? "wrong"
                    : "dim";
              }
              return (
                <button
                  key={`${item.key}-${optionIndex}`}
                  type="button"
                  disabled={Boolean(outcome)}
                  onClick={() => choose(displayIndex)}
                  aria-label={`${letter}: ${text}${
                    state === "correct"
                      ? isSelected
                        ? " (your answer, correct)"
                        : " (correct answer)"
                      : state === "wrong"
                        ? " (your answer, wrong)"
                        : ""
                  }`}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:cursor-default",
                    state === "idle" &&
                      "border-border bg-background hover:border-foreground/30 hover:bg-muted",
                    state === "correct" &&
                      "border-emerald-600 bg-emerald-600/12 text-emerald-900 dark:text-emerald-100",
                    state === "wrong" &&
                      "border-red-600 bg-red-600/12 text-red-900 dark:text-red-100",
                    state === "dim" && "border-border bg-background opacity-55",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold",
                      state === "correct" &&
                        "border-emerald-600 bg-emerald-600 text-white",
                      state === "wrong" &&
                        "border-red-600 bg-red-600 text-white",
                    )}
                  >
                    {state === "correct" ? (
                      <CircleCheck className="size-4" />
                    ) : state === "wrong" ? (
                      <CircleX className="size-4" />
                    ) : (
                      letter
                    )}
                  </span>
                  <span lang={language} className="min-w-0 pt-0.5 break-words">
                    {text}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : null}

      <div role="status" aria-live="polite">
        {item && outcome ? (
          <div
            className={cn(
              "rounded-lg border-l-4 px-3 py-2 text-sm",
              outcome.isCorrect
                ? "border-emerald-600 bg-emerald-600/8"
                : "border-red-600 bg-red-600/8",
            )}
          >
            <p className="font-semibold">
              {outcome.isCorrect
                ? "Correct!"
                : `Not quite. The correct answer is ${
                    OPTION_LETTERS[correctDisplay] ?? ""
                  }.`}
            </p>
            {item.explanation ? (
              <p
                lang={language}
                className="mt-1 leading-relaxed text-muted-foreground"
              >
                {item.explanation}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {item ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRewatch(item.answerTimestampSec)}
            className="focus-visible:ring-ring/60"
          >
            <RotateCcw aria-hidden="true" />
            Rewatch at{" "}
            {formatClock(Math.max(0, item.answerTimestampSec - startOffsetSec))}
          </Button>
          {outcome ? (
            <Button
              ref={nextRef}
              onClick={next}
              aria-keyshortcuts="Enter"
              className="focus-visible:ring-ring/60"
            >
              {isLast ? "See results" : "Next question"}
              <ArrowRight aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
