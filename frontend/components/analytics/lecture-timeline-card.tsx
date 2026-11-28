import {
  LectureTimeline,
  type TimelineItem,
} from "@/components/analytics/lecture-timeline";

import { answeredCount } from "@/lib/accuracy";
import type { LectureSummary, QuestionWithStats } from "@/lib/api-client";
import { humanizeTopic } from "@/lib/format";

/** The lecture as one timeline: where each question sits and how it went. */
export function LectureTimelineCard({
  lecture,
  questions,
}: {
  lecture: LectureSummary;
  questions: QuestionWithStats[];
}) {
  const items: TimelineItem[] = questions.map((question) => ({
    id: question.id,
    start: question.covered_start_sec,
    end: question.covered_end_sec,
    time: question.answer_timestamp_sec,
    accuracy: answeredCount(question) > 0 ? question.stats.accuracy : null,
    answers: answeredCount(question),
    topic: humanizeTopic(question.topic_tag),
    text: question.question_text,
    active: question.is_active,
  }));
  const starts = items.map((item) => item.start);
  const ends = items.map((item) => item.end);
  const start = Math.min(lecture.speech_start_sec, ...starts);
  const end = Math.max(
    lecture.speech_end_sec ?? lecture.duration_sec ?? 0,
    ...ends,
  );

  return (
    <section
      id="lecture-timeline"
      aria-labelledby="lecture-timeline-heading"
      className="flex scroll-mt-20 flex-col gap-4"
    >
      <div className="flex flex-col gap-1 border-b pb-3">
        <h2
          id="lecture-timeline-heading"
          className="text-[1.0625rem] font-semibold tracking-tight"
        >
          Accuracy along the lecture
        </h2>
        <p className="text-caption text-muted-foreground">
          Each bar is the part of the lecture a question asks about, colored by
          how many students got it right; overlapping parts stack upward. Hover
          for details, select to open the question.
        </p>
      </div>
      {items.length === 0 ? (
        <p className="py-10 text-sm text-muted-foreground">
          The timeline appears once the lecture has questions.
        </p>
      ) : (
        <LectureTimeline items={items} start={start} end={end} />
      )}
    </section>
  );
}
