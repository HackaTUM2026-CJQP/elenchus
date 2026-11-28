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
      className="flex scroll-mt-20 flex-col gap-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 border-b pb-3">
        <div className="flex flex-col gap-1">
          <h2
            id="struggle-chart-heading"
            className="text-[1.0625rem] font-semibold tracking-tight"
          >
            The lecture, question by question
          </h2>
          <p className="text-caption text-muted-foreground">
            Each dot is a question at the moment the lecture explains it; the
            higher, the more students got it right. Select one to open it.
          </p>
        </div>
        <AccuracyLegend />
      </div>
      {points.length === 0 ? (
        <p className="py-10 text-sm text-muted-foreground">
          The chart appears once the lecture has questions.
        </p>
      ) : (
        <StruggleChart points={points} start={start} end={end} />
      )}
    </section>
  );
}
