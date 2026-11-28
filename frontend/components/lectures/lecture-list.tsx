import Link from "next/link";

import { ChevronRightIcon, FileUpIcon, ToggleLeftIcon } from "lucide-react";

import { AccuracyMeter } from "@/components/accuracy";
import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorState } from "@/components/error-state";
import {
  AttentionOverview,
  type AttentionEntry,
} from "@/components/lectures/attention-overview";
import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import type { AnalyticsOut, LectureSummary } from "@/lib/api-client";
import { getAnalyticsByLecture, getLectures } from "@/lib/backend";
import { courseSettingsHref } from "@/lib/course-nav";
import { formatTerm, pluralize } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";
import { cn } from "@/lib/utils";

type CourseGroup = {
  key: string;
  id: number;
  name: string;
  term: string | null;
  /** The lecturer enabled quizzes: students see them, recordings are
   * processed. */
  quizzesEnabled: boolean;
  lectures: LectureSummary[];
};

/** Lectures grouped by course, newest course activity first. */
function groupByCourse(lectures: LectureSummary[]): CourseGroup[] {
  const groups = new Map<string, CourseGroup>();
  for (const lecture of lectures) {
    const key = `${lecture.course.id}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        id: lecture.course.id,
        name: lecture.course.name,
        term: formatTerm(lecture.course),
        quizzesEnabled: lecture.course.allowed_for_processing,
        lectures: [],
      };
      groups.set(key, group);
    }
    group.lectures.push(lecture);
  }
  return [...groups.values()];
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
      <TableCell className="py-3.5 pl-0 whitespace-normal">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/lectures/${lecture.tum_stream_id}`}
            className="line-clamp-2 text-[0.9375rem] leading-snug font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {lecture.title}
          </Link>
          <span className="flex flex-wrap gap-x-3 text-caption text-muted-foreground md:hidden">
            <span>{pluralize(lecture.active_question_count, "question")}</span>
            <span>{pluralize(lecture.total_attempts, "answer")}</span>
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
      <TableCell className="text-right tabular-nums max-md:hidden">
        {lecture.active_question_count}
        {hidden > 0 && (
          <span className="block text-caption text-muted-foreground">
            +{hidden} hidden
          </span>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums max-md:hidden">
        {lecture.total_attempts.toLocaleString("en-GB")}
      </TableCell>
      <TableCell>
        <AccuracyMeter fraction={lecture.avg_accuracy} />
      </TableCell>
      <TableCell className="max-lg:hidden">
        <AttentionCount count={attention} />
      </TableCell>
      <TableCell className="w-6 pr-0">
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
  first,
}: {
  group: CourseGroup;
  analytics: Map<number, AnalyticsOut>;
  first: boolean;
}) {
  return (
    <TableBody>
      <TableRow className="border-b-0 hover:bg-transparent">
        <TableHead
          colSpan={6}
          scope="rowgroup"
          className={cn("h-auto px-0 pb-1", first ? "pt-4" : "pt-8")}
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-6">
            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[1.0625rem] font-semibold tracking-tight text-foreground">
                {group.name}
              </span>
              {!group.quizzesEnabled && (
                <Link
                  href={courseSettingsHref(group.id)}
                  className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-caption font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ToggleLeftIcon className="size-3.5" aria-hidden />
                  Quizzes off
                </Link>
              )}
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
      text: "Paste a TUM Live link of a course whose quizzes are on.",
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
      <ImportLectureDialog />
    </section>
  );
}

export async function LectureList() {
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
  const attention: AttentionEntry[] = answered.flatMap((lecture) =>
    (analytics.get(lecture.tum_stream_id)?.needs_attention ?? []).map(
      (item) => ({ lecture, item }),
    ),
  );
  const processing = lectures.filter((lecture) =>
    isProcessing(lecture.status),
  ).length;

  return (
    <div className="flex flex-col gap-12">
      <AttentionOverview
        entries={attention}
        answeredLectures={answered.length}
      />
      <section
        aria-labelledby="lecture-list-heading"
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2
            id="lecture-list-heading"
            className="text-[1.0625rem] font-semibold tracking-tight"
          >
            By course
          </h2>
          {processing > 0 ? (
            <AutoRefresh
              label={`${pluralize(processing, "lecture")} processing, updating automatically`}
            />
          ) : (
            <span className="text-caption text-muted-foreground">
              {pluralize(lectures.length, "lecture")}
            </span>
          )}
        </div>
        <Table className="text-sm">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-0 text-caption font-normal text-muted-foreground">
                Course and lecture
              </TableHead>
              <TableHead className="w-24 text-right text-caption font-normal text-muted-foreground max-md:hidden">
                Questions
              </TableHead>
              <TableHead className="w-24 text-right text-caption font-normal text-muted-foreground max-md:hidden">
                Answers
              </TableHead>
              <TableHead className="w-32 text-caption font-normal text-muted-foreground">
                Accuracy
              </TableHead>
              <TableHead className="w-36 text-caption font-normal text-muted-foreground max-lg:hidden">
                Below 45 %
              </TableHead>
              <TableHead className="w-6 pr-0">
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {groupByCourse(lectures).map((group, index) => (
            <CourseRows
              key={group.key}
              group={group}
              analytics={analytics}
              first={index === 0}
            />
          ))}
        </Table>
      </section>
    </div>
  );
}

export function LectureListSkeleton() {
  return (
    <div className="flex flex-col gap-12" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading lectures…</span>
      {Array.from({ length: 2 }, (_, section) => (
        <div key={section} className="flex flex-col gap-4">
          <Skeleton className="h-6 w-56" />
          {Array.from({ length: 3 }, (_, row) => (
            <div key={row} className="flex items-center gap-6 border-b py-3">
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
