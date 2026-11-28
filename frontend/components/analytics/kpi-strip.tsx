import { ACCURACY_BANDS, accuracyBand } from "@/lib/accuracy";
import type { AnalyticsOut } from "@/lib/api-client";
import { formatPercent, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

function StatTile({
  label,
  value,
  caption,
  aside,
}: {
  label: string;
  value: string;
  caption: string;
  aside?: React.ReactNode;
}) {
  return (
    <div className="row-span-3 grid grid-rows-subgrid gap-1 rounded-xl border bg-card p-4 shadow-xs dark:shadow-none">
      <dt className="text-caption font-medium text-muted-foreground">
        {label}
      </dt>
      <dd className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-[1.75rem] leading-9 font-semibold tracking-tight">
          {value}
        </span>
        {aside}
      </dd>
      <dd className="text-caption text-muted-foreground">{caption}</dd>
    </div>
  );
}

/** Rates are fractions of all attempts; accuracy excludes skipped ones. */
function countOf(rate: number | null, total: number): number {
  return rate === null ? 0 : Math.round(rate * total);
}

export function KpiStrip({ analytics }: { analytics: AnalyticsOut }) {
  const total = analytics.total_attempts;
  const answered = analytics.answered_attempts;
  const skipped = countOf(analytics.skip_rate, total);
  const band = accuracyBand(analytics.overall_accuracy);

  return (
    <section aria-label="Key figures">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:gap-x-4 sm:gap-y-4 lg:grid-cols-4">
        <StatTile
          label="Accuracy"
          value={formatPercent(analytics.overall_accuracy)}
          caption={
            answered > 0
              ? `Correct of ${pluralize(answered, "answered attempt")}`
              : "No answers yet"
          }
          aside={
            band && (
              <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
                <span
                  aria-hidden
                  className={cn(
                    "size-2.5 rounded-full",
                    ACCURACY_BANDS[band].fill,
                  )}
                />
                {ACCURACY_BANDS[band].label}
              </span>
            )
          }
        />
        <StatTile
          label="Answered attempts"
          value={answered.toLocaleString("en-GB")}
          caption={
            total > 0
              ? `Anonymous first attempts, ${skipped} skipped`
              : "No attempts yet"
          }
        />
        <StatTile
          label="Rewatch before answer"
          value={formatPercent(analytics.rewatch_before_answer_rate)}
          caption={
            total > 0
              ? `${countOf(analytics.rewatch_before_answer_rate, total)} of ${total} replayed the part first`
              : "No attempts yet"
          }
        />
        <StatTile
          label="Skip rate"
          value={formatPercent(analytics.skip_rate)}
          caption={
            total > 0
              ? `${skipped} of ${total} skipped the question`
              : "No attempts yet"
          }
        />
      </dl>
    </section>
  );
}
