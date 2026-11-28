import { CheckIcon, TriangleAlertIcon } from "lucide-react";

import { mostChosenWrong } from "@/lib/accuracy";
import { formatPercent, OPTION_LETTERS, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * How the answers split over the four options. Each option is a row whose
 * background fills from the left to its share of the answers: TUM blue for
 * the correct option (marked with a check), TUM orange for the wrong option
 * most students chose, grey for the rest.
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
      className="flex flex-col gap-2"
      aria-label="Answer options and how often students chose them"
    >
      {options.map((option, index) => {
        const count = choiceCounts[index] ?? 0;
        const share = answered > 0 ? count / answered : 0;
        const correct = index === correctOptionIndex;
        const commonMistake = index === distractor;
        return (
          <li
            key={index}
            className={cn(
              "relative isolate overflow-hidden rounded-lg border bg-card",
              correct && "border-primary/50",
              commonMistake && "border-accuracy-weak/50",
            )}
          >
            {answered > 0 && (
              <span
                aria-hidden
                className={cn(
                  "absolute inset-y-0 left-0 -z-10 transition-[width] duration-500 motion-reduce:transition-none",
                  correct
                    ? "bg-primary/15 dark:bg-primary/25"
                    : commonMistake
                      ? "bg-accuracy-weak/20 dark:bg-accuracy-weak/25"
                      : "bg-muted-foreground/10",
                )}
                style={{ width: `${share * 100}%` }}
              />
            )}
            <div className="flex items-start gap-3 px-3 py-2.5">
              <span
                className={cn(
                  "mt-px flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  correct
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground ring-1 ring-border",
                )}
                aria-hidden
              >
                {correct ? (
                  <CheckIcon className="size-3.5" strokeWidth={3} />
                ) : (
                  OPTION_LETTERS[index]
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-sm leading-snug break-words">
                  <span className="sr-only">
                    Option {OPTION_LETTERS[index]}
                    {correct ? " (correct answer)" : ""}:{" "}
                  </span>
                  {option}
                </p>
                {(correct || commonMistake) && (
                  <p className="flex items-center gap-1 text-xs font-medium text-foreground/80">
                    {correct ? (
                      <>
                        <CheckIcon
                          className="size-3.5 text-primary"
                          strokeWidth={2.5}
                          aria-hidden
                        />
                        Correct answer
                      </>
                    ) : (
                      <>
                        <TriangleAlertIcon
                          className="size-3.5 text-accuracy-weak"
                          aria-hidden
                        />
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
                    {pluralize(count, "answer")}
                  </span>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
