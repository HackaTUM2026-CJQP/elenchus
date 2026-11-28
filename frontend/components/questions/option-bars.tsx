import { CheckIcon } from "lucide-react";

import { formatPercent, OPTION_LETTERS } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The four answer options with a horizontal bar per option showing how many
 * students picked it, so lecturers can spot misleading distractors.
 */
export function OptionBars({
  options,
  correctOptionIndex,
  choiceCounts,
}: {
  options: string[];
  correctOptionIndex: number;
  choiceCounts: number[];
}) {
  const answered = choiceCounts.reduce((sum, count) => sum + count, 0);

  return (
    <ol
      className="flex flex-col gap-2"
      aria-label="Answer options and how often students chose them"
    >
      {options.map((option, index) => {
        const count = choiceCounts[index] ?? 0;
        const share = answered > 0 ? count / answered : 0;
        const correct = index === correctOptionIndex;
        return (
          <li key={index} className="flex flex-col gap-1">
            <div className="flex items-start gap-2 text-sm">
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-md text-xs font-semibold",
                  correct
                    ? "bg-emerald-500 text-white dark:bg-emerald-600"
                    : "bg-muted text-muted-foreground",
                )}
                aria-hidden
              >
                {correct ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  OPTION_LETTERS[index]
                )}
              </span>
              <span className="min-w-0 flex-1 break-words">
                <span className="sr-only">
                  Option {OPTION_LETTERS[index]}
                  {correct ? " (correct answer)" : ""}:{" "}
                </span>
                {option}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {answered > 0 ? (
                  <>
                    <span
                      className={cn(
                        "font-medium",
                        correct
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-foreground",
                      )}
                    >
                      {formatPercent(share)}
                    </span>{" "}
                    ({count})
                  </>
                ) : (
                  "–"
                )}
              </span>
            </div>
            <div
              className="ml-7 h-1.5 overflow-hidden rounded-full bg-muted"
              aria-hidden
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-500",
                  correct ? "bg-emerald-500" : "bg-muted-foreground/50",
                )}
                style={{ width: `${share * 100}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
