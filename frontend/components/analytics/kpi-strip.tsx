import { RotateCcwIcon } from "lucide-react";

import type { AnalyticsOut } from "@/lib/api-client";
import { formatPercent, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

type Part = { key: string; label: string; count: number; fill: string };

/**
 * One whole split into parts: a thin bar whose blocks are proportional to the
 * counts, with a legend that names each part and gives its number.
 */
function SegmentedBar({ parts, label }: { parts: Part[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  const visible = parts.filter((part) => part.count > 0);
  return (
    <div className="flex flex-col gap-2.5">
      <div role="img" aria-label={label} className="flex h-2.5 gap-0.5">
        {visible.map((part) => (
          <span
            key={part.key}
            className={cn(
              "h-full min-w-1 rounded-[3px] first:rounded-l-full last:rounded-r-full",
              part.fill,
            )}
            style={{ flexGrow: total === 0 ? 1 : part.count }}
          />
        ))}
      </div>
      <ul
        aria-hidden
        className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-muted-foreground"
      >
        {parts.map((part) => (
          <li key={part.key} className="flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-full", part.fill)} />
            <span>
              <span className="font-medium text-foreground tabular-nums">
                {part.count.toLocaleString("en-GB")}
              </span>{" "}
              {part.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The lecture's key figures: the share of correct answers as the one big
 * number, and every attempt split into right, wrong and skipped next to it.
 */
export function KpiStrip({ analytics }: { analytics: AnalyticsOut }) {
  const total = analytics.total_attempts;
  const answered = analytics.answered_attempts;

  if (total === 0) {
    return (
      <p className="max-w-[70ch] text-lg text-muted-foreground">
        No student has answered a quiz in this lecture yet. Results appear here
        as soon as the first students watch it with the extension.
      </p>
    );
  }

  const right = Math.round((analytics.overall_accuracy ?? 0) * answered);
  const skipped = Math.max(0, total - answered);
  const rewatched = Math.round(
    (analytics.rewatch_before_answer_rate ?? 0) * total,
  );
  const parts: Part[] = [
    { key: "right", label: "right", count: right, fill: "bg-accuracy-solid" },
    {
      key: "wrong",
      label: "wrong",
      count: Math.max(0, answered - right),
      fill: "bg-accuracy-weak",
    },
    {
      key: "skipped",
      label: "skipped",
      count: skipped,
      fill: "bg-muted-foreground/35",
    },
  ];

  return (
    <section
      aria-label="Key figures"
      className="grid gap-x-10 gap-y-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center"
    >
      <div className="flex flex-col">
        <span className="text-5xl leading-none font-semibold tracking-tight">
          {formatPercent(analytics.overall_accuracy)}
        </span>
        <span className="mt-2 text-caption text-muted-foreground">
          correct of {pluralize(answered, "answer")}
        </span>
      </div>
      <div className="flex max-w-2xl flex-col gap-3">
        <SegmentedBar
          parts={parts}
          label={`${pluralize(total, "attempt")}: ${parts.map((part) => `${part.count} ${part.label}`).join(", ")}.`}
        />
        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <RotateCcwIcon aria-hidden className="size-3.5" />
          <span>
            <span className="font-medium text-foreground tabular-nums">
              {formatPercent(analytics.rewatch_before_answer_rate)}
            </span>{" "}
            ({rewatched.toLocaleString("en-GB")}) rewatched the part before
            answering
          </span>
        </p>
      </div>
    </section>
  );
}
