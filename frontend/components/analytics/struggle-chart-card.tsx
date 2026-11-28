import { AccuracyLegend } from "@/components/accuracy";
import {
  StruggleChart,
  type ChartPoint,
} from "@/components/analytics/struggle-chart";
import { SectionCard } from "@/components/section-card";

import { answeredCount } from "@/lib/accuracy";
import type { LectureSummary, QuestionWithStats } from "@/lib/api-client";
import { humanizeTopic } from "@/lib/format";

/** Card around the chart: title, how to read it, and the legend. */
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
    <SectionCard
      id="struggle-chart"
      title="The lecture, question by question"
      description="Each dot is a question at the moment the lecture explains it; the higher, the more students got it right. Larger dots have more answers. Select one to open it."
      aside={<AccuracyLegend className="pt-0.5" />}
    >
      <div className="px-4 pt-6 pb-5 sm:px-5">
        {points.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            The chart appears once the lecture has questions.
          </p>
        ) : (
          <StruggleChart points={points} start={start} end={end} />
        )}
      </div>
    </SectionCard>
  );
}
