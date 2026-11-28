import { ACCURACY_BANDS, accuracyBand } from "@/lib/accuracy";
import type { AnalyticsOut } from "@/lib/api-client";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

function Figure({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-semibold text-foreground tabular-nums">
      {children}
    </span>
  );
}

/**
 * The lecture's key figures as one sentence instead of a row of stat cards:
 * how many answered, how many got it right, how many rewatched or skipped.
 */
export function KpiStrip({ analytics }: { analytics: AnalyticsOut }) {
  const total = analytics.total_attempts;
  const answered = analytics.answered_attempts;
  const band = accuracyBand(analytics.overall_accuracy);

  if (total === 0) {
    return (
      <p className="max-w-[70ch] text-lg text-muted-foreground">
        No student has answered a quiz in this lecture yet. Results appear here
        as soon as the first students watch it with the extension.
      </p>
    );
  }

  return (
    <section aria-label="Key figures">
      <p className="max-w-[70ch] text-lg leading-relaxed text-pretty text-muted-foreground">
        <Figure>{answered.toLocaleString("en-GB")}</Figure> answers so far.
        Students got{" "}
        <span className="inline-flex items-baseline gap-1.5">
          {band && (
            <span
              aria-hidden
              className={cn(
                "inline-block size-2.5 translate-y-[-1px] rounded-full",
                ACCURACY_BANDS[band].fill,
              )}
            />
          )}
          <Figure>{formatPercent(analytics.overall_accuracy)}</Figure>
        </span>{" "}
        right,{" "}
        <Figure>{formatPercent(analytics.rewatch_before_answer_rate)}</Figure>{" "}
        rewatched the part before answering and{" "}
        <Figure>{formatPercent(analytics.skip_rate)}</Figure> skipped the
        question.
      </p>
    </section>
  );
}
