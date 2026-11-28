import { ListChecksIcon, Loader2Icon, PlusIcon } from "lucide-react";

import { QuestionCard } from "@/components/questions/question-card";
import { QuestionFormDialog } from "@/components/questions/question-form-dialog";
import { Button } from "@/components/ui/button";

import type { LectureSummary, QuestionWithStats } from "@/lib/api-client";
import { formatTimestamp, pluralize } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";

function EmptyTimeline({ lecture }: { lecture: LectureSummary }) {
  const processing = isProcessing(lecture.status);
  const Icon = processing ? Loader2Icon : ListChecksIcon;
  const message = processing
    ? "The AI is generating questions. The first quiz appears as soon as the first ~25 minutes are processed."
    : lecture.status === "failed"
      ? "No questions could be generated because processing failed. You can still add your own questions."
      : "This lecture has no questions yet. Add your own to build a quiz.";
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
      <Icon
        className={`size-8 text-muted-foreground ${processing ? "animate-spin motion-reduce:animate-none" : ""}`}
        aria-hidden
      />
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

export function QuestionTimeline({
  lecture,
  questions,
}: {
  lecture: LectureSummary;
  questions: QuestionWithStats[];
}) {
  const active = questions.filter((question) => question.is_active).length;
  const verified = questions.filter(
    (question) => question.is_verified_by_lecturer,
  ).length;
  const mandatory = questions.filter(
    (question) => question.is_pinned_mandatory,
  ).length;
  const sorted = [...questions].sort(
    (a, b) => a.answer_timestamp_sec - b.answer_timestamp_sec,
  );

  return (
    <section aria-labelledby="timeline-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-0.5">
          <h2 id="timeline-heading" className="text-lg font-semibold">
            Question timeline
          </h2>
          <p className="text-sm text-muted-foreground">
            {pluralize(questions.length, "question")} · {active} active ·{" "}
            {verified} verified · {mandatory} mandatory
          </p>
        </div>
        <QuestionFormDialog
          mode="create"
          tumStreamId={lecture.tum_stream_id}
          trigger={
            <Button>
              <PlusIcon data-icon="inline-start" aria-hidden />
              Add Custom Question
            </Button>
          }
        />
      </div>

      {sorted.length === 0 ? (
        <EmptyTimeline lecture={lecture} />
      ) : (
        <ol className="relative flex flex-col gap-4 sm:ml-24">
          <span
            className="absolute top-2 bottom-2 -left-[1.6rem] hidden w-px bg-border sm:block"
            aria-hidden
          />
          {sorted.map((question) => (
            <li key={question.id} className="relative">
              <span
                className="absolute top-4 -left-[6rem] hidden w-[3.25rem] text-right font-mono text-xs text-muted-foreground tabular-nums sm:block"
                aria-hidden
              >
                {formatTimestamp(question.answer_timestamp_sec)}
              </span>
              <span
                className={`absolute top-4.5 -left-[1.95rem] hidden size-3 rounded-full ring-4 ring-background sm:block ${question.is_active ? "bg-primary" : "bg-muted-foreground/40"}`}
                aria-hidden
              />
              <QuestionCard
                question={question}
                courseSlug={lecture.course.slug}
              />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
