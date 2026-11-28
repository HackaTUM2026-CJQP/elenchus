import { AccuracyDot } from "@/components/accuracy";
import { StatTile, StatTiles } from "@/components/stat-tile";

import { NEEDS_ATTENTION_THRESHOLD } from "@/lib/accuracy";
import type { AnalyticsOut } from "@/lib/api-client";
import { formatPercent, pluralize } from "@/lib/format";

/**
 * The lecture's key figures: how many got it right, how many answered,
 * rewatched or skipped, and how many topics to revisit.
 */
export function KpiStrip({
  analytics,
  topicsToRevisit,
}: {
  analytics: AnalyticsOut;
  topicsToRevisit: number;
}) {
  const none = analytics.total_attempts === 0;
  const flagged = analytics.needs_attention.length;
  const answeredQuestions = analytics.questions.filter(
    (question) => question.attempts > question.skipped,
  ).length;

  return (
    <StatTiles
      label="Key figures of this lecture"
      className="grid-cols-2 @2xl/main:grid-cols-3 @5xl/main:grid-cols-5"
    >
      <StatTile
        label="Accuracy"
        value={
          <>
            <AccuracyDot fraction={analytics.overall_accuracy} />
            {formatPercent(analytics.overall_accuracy)}
          </>
        }
        detail={none ? "No answers yet" : "Of the answers were correct"}
      />
      <StatTile
        label="Answers"
        value={analytics.answered_attempts.toLocaleString("en-GB")}
        detail={
          none
            ? "Students answer in the extension"
            : `On ${pluralize(answeredQuestions, "question")}`
        }
      />
      <StatTile
        label="Rewatched first"
        value={formatPercent(analytics.rewatch_before_answer_rate)}
        detail="Replayed the part before answering"
      />
      <StatTile
        label="Skipped"
        value={formatPercent(analytics.skip_rate)}
        detail="Of the questions shown"
      />
      <StatTile
        label="Topics to revisit"
        tone="attention"
        value={topicsToRevisit}
        className="col-span-2 @2xl/main:col-span-2 @5xl/main:col-span-1"
        detail={
          flagged > 0
            ? `${pluralize(flagged, "question")} below ${formatPercent(NEEDS_ATTENTION_THRESHOLD)}`
            : `No question below ${formatPercent(NEEDS_ATTENTION_THRESHOLD)}`
        }
      />
    </StatTiles>
  );
}
