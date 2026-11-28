import { AccuracyLegend } from "@/components/accuracy";
import {
  StruggleChart,
  type ChartPoint,
} from "@/components/analytics/struggle-chart";

import { answeredCount } from "@/lib/accuracy";
import type { LectureSummary, QuestionWithStats } from "@/lib/api-client";
import { humanizeTopic } from "@/lib/format";

/** Section around the chart: title, how to read it, and the legend. */
export function StruggleChartCard({
  lecture,
  questions,
}: {
  lecture: LectureSummary;
  questions: QuestionWithStats[];
}) {
  const points: ChartPoint[] = questions.map((question) => ({
    id: question.id,
    time: question.answer_timestamp_sec,
    accuracy: answeredCount(question) > 0 ? question.stats.accuracy : null,
    answers: answeredCount(question),
    topic: humanizeTopic(question.topic_tag),
    text: question.question_text,
    active: question.is_active,
  }));
  const times = points.map((point) => point.time);
  const start = Math.min(lecture.speech_start_sec, ...times);
  const end = Math.max(
    lecture.speech_end_sec ?? lecture.duration_sec ?? 0,
    ...times,
  );

  return (
    <section
      id="struggle-chart"
      aria-labelledby="struggle-chart-heading"
      className="flex scroll-mt-20 flex-col gap-5 rounded-xl border bg-card p-4 shadow-xs sm:p-6 dark:shadow-none"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="struggle-chart-heading"
            className="text-base font-semibold tracking-tight"
          >
            Where students struggle
          </h2>
          <p className="text-caption text-muted-foreground">
            Share of correct answers per question across the lecture (skips
            excluded). Bigger dots have more answers; select one to open the
            question.
          </p>
        </div>
        <AccuracyLegend />
      </div>
      {points.length === 0 ? (
        <p className="rounded-lg bg-muted/60 px-4 py-10 text-center text-sm text-muted-foreground">
          The chart appears once the lecture has questions.
        </p>
      ) : (
        <StruggleChart points={points} start={start} end={end} />
      )}
    </section>
  );
}
