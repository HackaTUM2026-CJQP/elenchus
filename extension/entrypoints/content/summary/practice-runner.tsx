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

import { ArrowRight, LoaderCircle, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatClock, OPTION_LETTERS } from "@/lib/format";

import {
  AccuracyMeter,
  AnswerOption,
  FeedbackNote,
  optionState,
  ResultList,
} from "../answer-ui";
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
    const answered = entries.flatMap((e) =>
      e.status === "ready" && outcomes[e.item.key]
        ? [{ item: e.item, outcome: outcomes[e.item.key]! }]
        : [],
    );
    const correct = answered.filter((a) => a.outcome.isCorrect).length;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="text-xl font-semibold tabular-nums outline-none"
          >
            {correct} of {answered.length} correct
          </h3>
          {answered.length > 0 ? (
            <AccuracyMeter
              fraction={correct / answered.length}
              className="pb-1"
            />
          ) : null}
        </div>
        {answered.length > 0 ? (
          <ResultList
            lang={language}
            items={answered.map(({ item, outcome }) => ({
              key: item.key,
              text: item.text,
              result: outcome.isCorrect ? "correct" : "wrong",
            }))}
          />
        ) : null}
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
        <p className="text-sm font-semibold">
          Question {index + 1} of {entries.length}
        </p>
        {item?.note ? (
          <span
            lang={item.questionId === null ? language : undefined}
            className="inline-flex h-6 items-center rounded-md bg-muted px-2 text-xs font-medium text-muted-foreground"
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
            className="text-base leading-snug font-semibold outline-none @md:text-[1.0625rem]"
          >
            {item.text}
          </h3>
          <div role="group" aria-label="Answer options" className="grid gap-2">
            {item.order.map((optionIndex, displayIndex) => (
              <AnswerOption
                key={`${item.key}-${optionIndex}`}
                letter={OPTION_LETTERS[displayIndex] ?? ""}
                text={item.options[optionIndex] ?? ""}
                lang={language}
                state={optionState(
                  Boolean(outcome),
                  optionIndex === item.correctOptionIndex,
                  outcome?.selectedOptionIndex === optionIndex,
                )}
                isSelected={outcome?.selectedOptionIndex === optionIndex}
                disabled={Boolean(outcome)}
                onClick={() => choose(displayIndex)}
              />
            ))}
          </div>
        </>
      ) : null}

      <div role="status" aria-live="polite">
        {item && outcome ? (
          <FeedbackNote
            correct={outcome.isCorrect}
            correctLetter={OPTION_LETTERS[correctDisplay] ?? ""}
            explanation={item.explanation}
            lang={language}
          />
        ) : null}
      </div>

      {item ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRewatch(item.answerTimestampSec)}
            className="-ml-1.5 text-primary-ink hover:bg-primary/8 hover:text-primary-ink"
          >
            <RotateCcw aria-hidden="true" />
            Rewatch at{" "}
            {formatClock(Math.max(0, item.answerTimestampSec - startOffsetSec))}
          </Button>
          {outcome ? (
            <Button
              ref={nextRef}
              size="lg"
              onClick={next}
              aria-keyshortcuts="Enter"
              className="px-3.5"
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
