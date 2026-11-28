/**
 * "Review answers": a read-only walkthrough of every asked question, quiz by
 * quiz: the student's choice, the correct answer, the explanation, the
 * latest retry and a jump to the part of the lecture that explains it.
 */
import { cn } from "cn";
import { CircleCheck, CircleMinus, CircleX, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { AskedQuestion, AskedResult } from "@/lib/export/asked-questions";
import { formatClock, OPTION_LETTERS } from "@/lib/format";

const RESULT_BADGES: Record<
  AskedResult,
  { label: string; className: string; Icon: typeof CircleCheck }
> = {
  correct: {
    label: "Correct",
    className: "bg-emerald-600/12 text-emerald-700 dark:text-emerald-400",
    Icon: CircleCheck,
  },
  wrong: {
    label: "Wrong",
    className: "bg-red-600/12 text-red-700 dark:text-red-400",
    Icon: CircleX,
  },
  skipped: {
    label: "Skipped",
    className: "bg-muted text-muted-foreground",
    Icon: CircleMinus,
  },
};

function groupByQuiz(items: readonly AskedQuestion[]) {
  const groups: {
    quizNumber: number;
    quizPlayerSec: number;
    items: AskedQuestion[];
  }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last?.quizNumber === item.quizNumber) {
      last.items.push(item);
    } else {
      groups.push({
        quizNumber: item.quizNumber,
        quizPlayerSec: item.quizPlayerSec,
        items: [item],
      });
    }
  }
  return groups;
}

export function ReviewList({
  items,
  language,
  onRewatch,
}: {
  items: readonly AskedQuestion[];
  language: string | undefined;
  onRewatch: (recordingSec: number) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {groupByQuiz(items).map((group) => (
        <section
          key={group.quizNumber}
          aria-label={`Quiz ${group.quizNumber}`}
          className="flex flex-col gap-2"
        >
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Quiz {group.quizNumber} · paused at{" "}
            {formatClock(group.quizPlayerSec)}
          </h3>
          <ol className="flex flex-col gap-2">
            {group.items.map((item) => (
              <ReviewItem
                key={item.question.id}
                item={item}
                language={language}
                onRewatch={onRewatch}
              />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function ReviewItem({
  item,
  language,
  onRewatch,
}: {
  item: AskedQuestion;
  language: string | undefined;
  onRewatch: (recordingSec: number) => void;
}) {
  const { question, answer, result, retry } = item;
  const badge = RESULT_BADGES[result];
  const selected = answer.skipped ? null : answer.selectedOptionIndex;
  const notes: string[] = [];
  if (result === "skipped") {
    notes.push("You skipped this question.");
  }
  if (retry) {
    notes.push(
      `Retried: ${retry.isCorrect ? "correct" : "wrong"}${
        retry.rephraseId ? " (reworded)" : ""
      }.`,
    );
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
      <div className="flex items-start justify-between gap-3">
        <p lang={language} className="leading-snug font-medium">
          {question.question_text}
        </p>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
            badge.className,
          )}
        >
          <badge.Icon className="size-3.5" aria-hidden="true" />
          {badge.label}
        </span>
      </div>
      <ul className="grid gap-1 text-sm" aria-label="Options">
        {question.options.map((option, index) => {
          const isCorrect = index === question.correct_option_index;
          const isSelected = index === selected;
          return (
            <li
              key={index}
              className={cn(
                "flex items-start gap-2 rounded-md px-2 py-1",
                isCorrect &&
                  "bg-emerald-600/12 text-emerald-900 dark:text-emerald-100",
                isSelected &&
                  !isCorrect &&
                  "bg-red-600/12 text-red-900 dark:text-red-100",
                !isCorrect && !isSelected && "text-muted-foreground",
              )}
            >
              <span aria-hidden="true" className="w-4 shrink-0 font-semibold">
                {OPTION_LETTERS[index]}
              </span>
              <span lang={language} className="min-w-0 break-words">
                {option}
              </span>
              {isSelected || isCorrect ? (
                <span className="ml-auto shrink-0 text-xs font-medium">
                  {isSelected && isCorrect
                    ? "Your answer, correct"
                    : isSelected
                      ? "Your answer"
                      : "Correct answer"}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {question.explanation ? (
        <p
          lang={language}
          className="text-sm leading-relaxed text-muted-foreground"
        >
          {question.explanation}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{notes.join(" ")}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onRewatch(question.answer_timestamp_sec)}
          aria-label={`Rewatch the explanation at ${formatClock(item.answerPlayerSec)}`}
          className="focus-visible:ring-ring/60"
        >
          <RotateCcw aria-hidden="true" />
          Rewatch at {formatClock(item.answerPlayerSec)}
        </Button>
      </div>
    </li>
  );
}
