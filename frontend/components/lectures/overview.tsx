import Link from "next/link";

import { ChevronRightIcon, FileUpIcon } from "lucide-react";

import { AccuracyDot, AccuracyMeter } from "@/components/accuracy";
import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorState } from "@/components/error-state";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { StrugglingTopics } from "@/components/lectures/struggling-topics";
import { SectionCard } from "@/components/section-card";
import { StatTile, StatTiles } from "@/components/stat-tile";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { NEEDS_ATTENTION_THRESHOLD } from "@/lib/accuracy";
import type { AnalyticsOut, LectureSummary } from "@/lib/api-client";
import { getAnalyticsByLecture, getLectures } from "@/lib/backend";
import { buildCourseNav, courseAnchor } from "@/lib/course-nav";
import { formatPercent, formatTerm, pluralize } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";
import { groupByTopic, type FlaggedQuestion } from "@/lib/topics";

type CourseGroup = {
  id: number;
  name: string;
  term: string | null;
  lectures: LectureSummary[];
};

/** Lectures grouped by course, in the order the backend lists them. */
function groupByCourse(lectures: LectureSummary[]): CourseGroup[] {
  const groups = new Map<number, CourseGroup>();
  for (const lecture of lectures) {
    let group = groups.get(lecture.course.id);
    if (!group) {
      group = {
        id: lecture.course.id,
        name: lecture.course.name,
        term: formatTerm(lecture.course),
        lectures: [],
      };
      groups.set(lecture.course.id, group);
    }
    group.lectures.push(lecture);
  }
  return [...groups.values()];
}

/** Correct answers over all answered quizzes, weighted by answers. */
function overallAccuracy(analytics: Iterable<AnalyticsOut>): number | null {
  let correct = 0;
  let answered = 0;
  for (const entry of analytics) {
    if (entry.overall_accuracy !== null && entry.answered_attempts > 0) {
      correct += entry.overall_accuracy * entry.answered_attempts;
      answered += entry.answered_attempts;
    }
  }
  return answered > 0 ? correct / answered : null;
}

function AttentionCount({ count }: { count: number | null }) {
  if (count === null || count === 0) {
    return <span className="text-muted-foreground">None</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-accuracy-weak-ink">
      <span aria-hidden className="size-2 rounded-full bg-accuracy-weak" />
      {pluralize(count, "question")}
    </span>
  );
}

function LectureRow({
  lecture,
  analytics,
}: {
  lecture: LectureSummary;
  analytics: AnalyticsOut | undefined;
}) {
  const hidden = lecture.question_count - lecture.active_question_count;
  const processing = isProcessing(lecture.status);
  const attention = analytics ? analytics.needs_attention.length : null;

  return (
    <TableRow className="group/row relative">
      <TableCell className="py-3.5 pl-4 whitespace-normal sm:pl-5">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/lectures/${lecture.tum_stream_id}`}
            className="line-clamp-2 text-[0.9375rem] leading-snug font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {lecture.title}
          </Link>
          <span className="text-caption text-muted-foreground tabular-nums @3xl/main:hidden">
            {pluralize(lecture.active_question_count, "question")},{" "}
            {pluralize(lecture.total_attempts, "answer")}
          </span>
          {lecture.status !== "completed" && (
            <div className="flex flex-col gap-1.5 pt-1">
              <LectureStatusBadge
                status={lecture.status}
                className="h-6 w-fit px-2"
              />
              {processing && (
                <div className="max-w-md">
                  <ProcessingProgress lecture={lecture} />
                </div>
              )}
              {lecture.status === "failed" && (
                <p className="line-clamp-2 text-caption text-destructive">
                  {lecture.error_message ??
                    "Processing failed for an unknown reason."}
                </p>
              )}
            </div>
          )}
        </div>
      </TableCell>
      <TableCell className="text-right tabular-nums @max-3xl/main:hidden">
        {lecture.active_question_count}
        {hidden > 0 && (
          <span className="block text-caption text-muted-foreground">
            +{hidden} hidden
          </span>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums @max-3xl/main:hidden">
        {lecture.total_attempts.toLocaleString("en-GB")}
      </TableCell>
      <TableCell className="pl-6">
        <AccuracyMeter fraction={lecture.avg_accuracy} />
      </TableCell>
      <TableCell className="@max-4xl/main:hidden">
        <AttentionCount count={attention} />
      </TableCell>
      <TableCell className="w-10 pr-4 sm:pr-5">
        <ChevronRightIcon
          aria-hidden
          className="ml-auto size-4 text-muted-foreground transition-transform group-hover/row:translate-x-0.5"
        />
      </TableCell>
    </TableRow>
  );
}

function CourseRows({
  group,
  analytics,
}: {
  group: CourseGroup;
  analytics: Map<number, AnalyticsOut>;
}) {
  return (
    <TableBody>
      <TableRow
        id={courseAnchor(group.id)}
        className="scroll-mt-20 border-b bg-muted/50 hover:bg-muted/50"
      >
        <TableHead
          colSpan={6}
          scope="rowgroup"
          className="h-auto px-4 py-2.5 whitespace-normal sm:px-5"
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5">
            <span className="text-sm font-semibold text-foreground">
              {group.name}
            </span>
            {group.term && (
              <span className="text-caption font-normal text-muted-foreground">
                {group.term}
              </span>
            )}
          </span>
        </TableHead>
      </TableRow>
      {group.lectures.map((lecture) => (
        <LectureRow
          key={lecture.lecture_id}
          lecture={lecture}
          analytics={analytics.get(lecture.tum_stream_id)}
        />
      ))}
    </TableBody>
  );
}

function EmptyLectures() {
  const steps = [
    {
      title: "Import a recording",
      text: "Paste a TUM Live link and, if you like, attach the slide PDF.",
    },
    {
      title: "Review the questions",
      text: "The AI transcribes the lecture and writes quiz questions, the first 25 minutes first.",
    },
    {
      title: "See where students struggle",
      text: "Students answer in the browser extension; their anonymous results appear here.",
    },
  ];
  return (
    <section className="flex flex-col items-center gap-8 rounded-xl border border-dashed bg-card px-6 py-12 text-center sm:py-16">
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <FileUpIcon className="size-6" aria-hidden />
      </span>
      <div className="flex max-w-md flex-col gap-2">
        <h2 className="text-lg font-semibold tracking-tight">
          Import your first lecture
        </h2>
        <p className="text-sm text-muted-foreground">
          Lectures that students open with the extension appear here
          automatically, too.
        </p>
      </div>
      <ol className="grid w-full max-w-3xl gap-4 text-left sm:grid-cols-3">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className="flex gap-3 rounded-lg bg-muted/60 p-4"
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-xs font-semibold ring-1 ring-border">
              {index + 1}
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-sm font-medium">{step.title}</span>
              <span className="text-caption text-muted-foreground">
                {step.text}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The overview: key figures over every lecture, the topics students struggle
 * with, and the lectures grouped by course.
 */
export async function Overview() {
  const result = await getLectures();
  if (!result.ok) {
    return (
      <ErrorState title="Couldn't load the lectures" message={result.message} />
    );
  }

  const lectures = result.data;
  if (lectures.length === 0) {
    return <EmptyLectures />;
  }

  const answered = lectures.filter((lecture) => lecture.total_attempts > 0);
  const analytics = await getAnalyticsByLecture(
    answered.map((lecture) => lecture.tum_stream_id),
  );
  const flagged: FlaggedQuestion[] = answered.flatMap((lecture) =>
    (analytics.get(lecture.tum_stream_id)?.needs_attention ?? []).map(
      (item) => ({ lecture, item }),
    ),
  );
  const topics = groupByTopic(flagged);
  const processing = lectures.filter((lecture) =>
    isProcessing(lecture.status),
  ).length;

  const courses = buildCourseNav(lectures).length;
  const questions = lectures.reduce(
    (sum, lecture) => sum + lecture.active_question_count,
    0,
  );
  const hiddenQuestions = lectures.reduce(
    (sum, lecture) =>
      sum + lecture.question_count - lecture.active_question_count,
    0,
  );
  const answers = lectures.reduce(
    (sum, lecture) => sum + lecture.total_attempts,
    0,
  );
  const accuracy = overallAccuracy(analytics.values());

  return (
    <div className="flex flex-col gap-8">
      <StatTiles
        label="Key figures over all lectures"
        className="grid-cols-2 @4xl/main:grid-cols-4"
      >
        <StatTile
          label="Lectures"
          value={lectures.length}
          detail={`In ${pluralize(courses, "course")}`}
        />
        <StatTile
          label="Questions"
          value={questions.toLocaleString("en-GB")}
          detail={
            hiddenQuestions > 0
              ? `Plus ${hiddenQuestions} hidden from students`
              : "All shown to students"
          }
        />
        <StatTile
          label="Answers"
          value={answers.toLocaleString("en-GB")}
          detail={
            accuracy === null ? (
              "No answers yet"
            ) : (
              <>
                <AccuracyDot
                  fraction={accuracy}
                  className="mr-1.5 size-2 -translate-y-px align-middle"
                />
                <span className="font-medium text-foreground tabular-nums">
                  {formatPercent(accuracy)}
                </span>{" "}
                answered correctly
              </>
            )
          }
        />
        <StatTile
          label="Topics to revisit"
          tone="attention"
          value={topics.length}
          detail={
            flagged.length > 0
              ? `${pluralize(flagged.length, "question")} below ${formatPercent(NEEDS_ATTENTION_THRESHOLD)}`
              : `No question below ${formatPercent(NEEDS_ATTENTION_THRESHOLD)}`
          }
        />
      </StatTiles>

      <StrugglingTopics groups={topics} answeredLectures={answered.length} />

      <SectionCard
        id="lectures"
        title="Lectures by course"
        description="Open a lecture to review its questions and answers."
        aside={
          processing > 0 ? (
            <AutoRefresh
              label={`${pluralize(processing, "lecture")} processing, updating automatically`}
            />
          ) : undefined
        }
      >
        <Table className="text-sm">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4 text-caption font-normal text-muted-foreground sm:pl-5">
                Lecture
              </TableHead>
              <TableHead className="w-24 text-right text-caption font-normal text-muted-foreground @max-3xl/main:hidden">
                Questions
              </TableHead>
              <TableHead className="w-24 text-right text-caption font-normal text-muted-foreground @max-3xl/main:hidden">
                Answers
              </TableHead>
              <TableHead className="w-36 pl-6 text-caption font-normal text-muted-foreground">
                Accuracy
              </TableHead>
              <TableHead className="w-36 text-caption font-normal text-muted-foreground @max-4xl/main:hidden">
                Below {formatPercent(NEEDS_ATTENTION_THRESHOLD)}
              </TableHead>
              <TableHead className="w-10 pr-4 sm:pr-5">
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {groupByCourse(lectures).map((group) => (
            <CourseRows key={group.id} group={group} analytics={analytics} />
          ))}
        </Table>
      </SectionCard>
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading lectures…</span>
      <div className="grid grid-cols-2 gap-3 @4xl/main:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-xl border bg-card px-4 pt-3.5 pb-4"
          >
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-8 w-14" />
            <Skeleton className="h-4 w-32 max-w-full" />
          </div>
        ))}
      </div>
      {Array.from({ length: 2 }, (_, section) => (
        <div key={section} className="flex flex-col rounded-xl border bg-card">
          <div className="flex flex-col gap-2 border-b px-5 py-4">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-full max-w-md" />
          </div>
          {Array.from({ length: 3 }, (_, row) => (
            <div
              key={row}
              className="flex items-center gap-6 border-b px-5 py-4 last:border-0"
            >
              <Skeleton className="h-5 w-12" />
              <Skeleton className="h-5 flex-1" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
