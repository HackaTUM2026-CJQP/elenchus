import Link from "next/link";

import { CircleCheckIcon, FileUpIcon, type LucideIcon } from "lucide-react";

import { AccuracyMeter } from "@/components/accuracy";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";

import {
  NEEDS_ATTENTION_MIN_ANSWERS,
  NEEDS_ATTENTION_THRESHOLD,
} from "@/lib/accuracy";
import { getLectures, getNeedsAttention } from "@/lib/backend";
import { formatPercent, formatTimestamp, pluralize } from "@/lib/format";
import {
  groupByTopic,
  type FlaggedQuestion,
  type TopicGroup,
} from "@/lib/needs-attention";
import { questionUrl } from "@/lib/question-hash";

function EmptyState({
  icon: Icon,
  title,
  text,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
}) {
  return (
    <section className="flex flex-col items-center gap-4 rounded-xl border border-dashed bg-card px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="flex max-w-md flex-col gap-1.5">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-pretty text-muted-foreground">{text}</p>
      </div>
    </section>
  );
}

function QuestionRow({ entry }: { entry: FlaggedQuestion }) {
  const { lecture, question } = entry;
  const answered = Math.max(0, question.attempts - question.skipped);

  return (
    <li className="relative flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/60 sm:px-5 @3xl/main:grid @3xl/main:grid-cols-[minmax(0,1fr)_8rem_6rem] @3xl/main:items-center @3xl/main:gap-x-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Link
          href={questionUrl(lecture.tum_stream_id, question.question_id)}
          className="line-clamp-2 text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
        >
          {question.question_text}
        </Link>
        <p className="truncate text-caption text-muted-foreground">
          {!lecture.course.allowed_for_processing && (
            <span className="font-medium text-foreground/80">
              Quizzes off ·{" "}
            </span>
          )}
          {lecture.title}, {lecture.course.name}, at{" "}
          <span className="tabular-nums">
            {formatTimestamp(question.answer_timestamp_sec)}
          </span>
        </p>
      </div>
      <div className="flex items-center gap-4 @3xl/main:contents">
        <AccuracyMeter
          fraction={question.accuracy}
          className="w-28 @3xl/main:w-auto"
        />
        <span className="text-caption text-muted-foreground tabular-nums @3xl/main:text-right">
          {pluralize(answered, "answer")}
        </span>
      </div>
    </li>
  );
}

function TopicCard({ group }: { group: TopicGroup }) {
  const headingId = `topic-${group.key.replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section
      aria-labelledby={headingId}
      className="overflow-hidden rounded-xl border bg-card"
    >
      <div className="flex items-baseline justify-between gap-4 border-b bg-muted/50 px-4 py-2.5 sm:px-5">
        <h2 id={headingId} className="text-sm font-semibold">
          {group.topic}
        </h2>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {pluralize(group.questions.length, "question")}
        </span>
      </div>
      <ul className="divide-y">
        {group.questions.map((entry) => (
          <QuestionRow key={entry.question.question_id} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

/** The questions that need attention over all lectures, grouped by topic. */
export async function NeedsAttention() {
  const lectures = await getLectures();
  if (!lectures.ok) {
    return (
      <ErrorState
        title="Couldn't load the lectures"
        message={lectures.message}
      />
    );
  }
  if (lectures.data.length === 0) {
    return (
      <EmptyState
        icon={FileUpIcon}
        title="No lectures yet"
        text="A lecture appears once a student opens it in TUM Live with the extension, or once you import it."
      />
    );
  }

  const flagged = await getNeedsAttention();
  if (!flagged.ok) {
    return (
      <ErrorState
        title="Couldn't load the questions"
        message={flagged.message}
      />
    );
  }

  const groups = groupByTopic(flagged.data);
  if (groups.length === 0) {
    const answered = lectures.data.some(
      (lecture) => lecture.total_attempts > 0,
    );
    return (
      <EmptyState
        icon={CircleCheckIcon}
        title={answered ? "Nothing needs attention" : "No answers yet"}
        text={
          answered
            ? `Every question with at least ${NEEDS_ATTENTION_MIN_ANSWERS} answers is at ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} or above.`
            : `Questions that fewer than ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} of students answer correctly show up here once students answer in TUM Live.`
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <TopicCard key={group.key} group={group} />
      ))}
    </div>
  );
}

export function NeedsAttentionSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading questions…</span>
      {Array.from({ length: 3 }, (_, card) => (
        <div key={card} className="overflow-hidden rounded-xl border bg-card">
          <div className="border-b bg-muted/50 px-5 py-3">
            <Skeleton className="h-4 w-40" />
          </div>
          <div className="flex items-center gap-6 px-5 py-4">
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-full max-w-lg" />
              <Skeleton className="h-3 w-56" />
            </div>
            <Skeleton className="h-4 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
