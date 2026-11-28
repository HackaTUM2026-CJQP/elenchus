import { CheckIcon, TriangleAlertIcon } from "lucide-react";

import { mostChosenWrong } from "@/lib/accuracy";
import { formatPercent, OPTION_LETTERS } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * How the answers split over the four options: one full-width bar per
 * option, the correct one in green with a check, the most common wrong
 * answer in red so misleading distractors stand out.
 */
export function OptionDistribution({
  options,
  correctOptionIndex,
  choiceCounts,
}: {
  options: string[];
  correctOptionIndex: number;
  choiceCounts: number[];
}) {
  const answered = choiceCounts.reduce((sum, count) => sum + count, 0);
  const distractor =
    answered > 0 ? mostChosenWrong(choiceCounts, correctOptionIndex) : null;

  return (
    <ol
      className="flex flex-col gap-4"
      aria-label="Answer options and how often students chose them"
    >
      {options.map((option, index) => {
        const count = choiceCounts[index] ?? 0;
        const share = answered > 0 ? count / answered : 0;
        const correct = index === correctOptionIndex;
        const commonMistake = index === distractor;
        return (
          <li key={index} className="flex flex-col gap-2">
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  "mt-px flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold",
                  correct
                    ? "bg-status-good text-white"
                    : "bg-muted text-muted-foreground",
                )}
                aria-hidden
              >
                {correct ? (
                  <CheckIcon className="size-4" strokeWidth={3} />
                ) : (
                  OPTION_LETTERS[index]
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-sm break-words">
                  <span className="sr-only">
                    Option {OPTION_LETTERS[index]}
                    {correct ? " (correct answer)" : ""}:{" "}
                  </span>
                  {option}
                </p>
                {(correct || commonMistake) && (
                  <p
                    className={cn(
                      "flex items-center gap-1 text-xs font-medium",
                      correct
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-red-700 dark:text-red-300",
                    )}
                  >
                    {correct ? (
                      <>
                        <CheckIcon className="size-3.5" aria-hidden />
                        Correct answer
                      </>
                    ) : (
                      <>
                        <TriangleAlertIcon className="size-3.5" aria-hidden />
                        Most chosen wrong answer
                      </>
                    )}
                  </p>
                )}
              </div>
              {answered > 0 && (
                <span className="shrink-0 text-right tabular-nums">
                  <span className="text-sm font-semibold">
                    {formatPercent(share)}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {count} {count === 1 ? "student" : "students"}
                  </span>
                </span>
              )}
            </div>
            {answered > 0 && (
              <div
                aria-hidden
                className="ml-9 h-2.5 overflow-hidden rounded-[4px] bg-muted"
              >
                <div
                  className={cn(
                    "h-full rounded-r-[4px] transition-[width] duration-500",
                    correct
                      ? "bg-status-good"
                      : commonMistake
                        ? "bg-status-critical"
                        : "bg-muted-foreground/45",
                  )}
                  style={{ width: `${share * 100}%` }}
                />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
