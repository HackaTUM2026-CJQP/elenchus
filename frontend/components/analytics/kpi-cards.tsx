import {
  HistoryIcon,
  SkipForwardIcon,
  TargetIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { accuracyTextClass } from "@/lib/accuracy";
import type { AnalyticsOut } from "@/lib/api-client";
import { formatPercent, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

function Kpi({
  title,
  value,
  hint,
  icon: Icon,
  valueClassName,
}: {
  title: string;
  value: string;
  hint: string;
  icon: LucideIcon;
  valueClassName?: string;
}) {
  return (
    <Card size="sm">
      <CardHeader className="grid-cols-[1fr_auto]">
        <CardTitle className="text-sm font-normal text-muted-foreground">
          {title}
        </CardTitle>
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      </CardHeader>
      <CardContent className="flex flex-col gap-0.5">
        <p
          className={cn(
            "text-2xl font-semibold tracking-tight tabular-nums",
            valueClassName,
          )}
        >
          {value}
        </p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

/** Rates are fractions of all attempts; accuracy excludes skipped ones. */
function countOf(rate: number | null, total: number): number {
  return rate === null ? 0 : Math.round(rate * total);
}

export function KpiCards({ analytics }: { analytics: AnalyticsOut }) {
  const total = analytics.total_attempts;
  return (
    <section
      aria-label="Key figures"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      <Kpi
        title="Overall accuracy"
        icon={TargetIcon}
        value={formatPercent(analytics.overall_accuracy)}
        valueClassName={accuracyTextClass(analytics.overall_accuracy)}
        hint={
          analytics.answered_attempts > 0
            ? `of ${pluralize(analytics.answered_attempts, "answered attempt")}`
            : "No answers yet"
        }
      />
      <Kpi
        title="Total attempts"
        icon={UsersIcon}
        value={String(total)}
        hint="Anonymous first attempts"
      />
      <Kpi
        title="Rewatch before answer"
        icon={HistoryIcon}
        value={formatPercent(analytics.rewatch_before_answer_rate)}
        hint={
          total > 0
            ? `${countOf(analytics.rewatch_before_answer_rate, total)} of ${total} rewatched first`
            : "No attempts yet"
        }
      />
      <Kpi
        title="Skip rate"
        icon={SkipForwardIcon}
        value={formatPercent(analytics.skip_rate)}
        hint={
          total > 0
            ? `${countOf(analytics.skip_rate, total)} of ${total} skipped`
            : "No attempts yet"
        }
      />
    </section>
  );
}
