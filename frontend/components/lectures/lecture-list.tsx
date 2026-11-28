import Link from "next/link";

import {
  ChevronRightIcon,
  FileUpIcon,
  ListChecksIcon,
  UsersIcon,
} from "lucide-react";

import { AccuracyMeter } from "@/components/accuracy";
import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorState } from "@/components/error-state";
import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { Skeleton } from "@/components/ui/skeleton";

import type { LectureSummary } from "@/lib/api-client";
import { getLectures } from "@/lib/backend";
import {
  formatDate,
  formatDateTime,
  formatTerm,
  pluralize,
} from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";

const COLUMNS =
  "lg:grid-cols-[minmax(0,1fr)_10rem_6rem_6rem_8rem_7rem_1rem] lg:gap-x-6";

function LectureRow({ lecture }: { lecture: LectureSummary }) {
  const term = formatTerm(lecture.course);
  const hidden = lecture.question_count - lecture.active_question_count;
  const processing = isProcessing(lecture.status);

  return (
    <li
      className={`group/row relative grid gap-3 px-4 py-4 transition-colors hover:bg-muted/60 lg:items-center lg:px-5 ${COLUMNS}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="truncate text-caption text-muted-foreground">
          {lecture.course.name}
          {term && <span> · {term}</span>}
        </p>
        <Link
          href={`/lectures/${lecture.tum_stream_id}`}
          className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
        >
          {lecture.title}
        </Link>
        {lecture.status === "failed" && (
          <p className="line-clamp-2 text-caption text-destructive">
            {lecture.error_message ??
              "Processing failed for an unknown reason."}
          </p>
        )}
        {processing && (
          <div className="mt-1 max-w-md">
            <ProcessingProgress lecture={lecture} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:contents">
        <div>
          <LectureStatusBadge status={lecture.status} className="h-6 px-2" />
        </div>
        <div className="flex items-center gap-1.5 text-caption text-muted-foreground lg:block lg:text-right">
          <ListChecksIcon className="size-3.5 lg:hidden" aria-hidden />
          <span className="font-medium text-foreground tabular-nums lg:text-sm">
            {lecture.active_question_count}
          </span>
          <span className="lg:hidden"> questions</span>
          {hidden > 0 && (
            <span className="lg:block lg:text-xs">
              <span className="lg:hidden"> ·</span> +{hidden} hidden
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-caption text-muted-foreground lg:block lg:text-right">
          <UsersIcon className="size-3.5 lg:hidden" aria-hidden />
          <span className="font-medium text-foreground tabular-nums lg:text-sm">
            {lecture.total_attempts.toLocaleString("en-GB")}
          </span>
          <span className="lg:hidden"> attempts</span>
        </div>
        <AccuracyMeter
          fraction={lecture.avg_accuracy}
          className="w-28 lg:w-auto"
        />
      </div>

      <time
        dateTime={lecture.updated_at}
        title={formatDateTime(lecture.updated_at)}
        className="text-caption text-muted-foreground tabular-nums max-lg:hidden"
      >
        {formatDate(lecture.updated_at)}
      </time>
      <ChevronRightIcon
        className="size-4 text-muted-foreground transition-transform group-hover/row:translate-x-0.5 max-lg:hidden"
        aria-hidden
      />
    </li>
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

  const processing = lectures.filter((lecture) =>
    isProcessing(lecture.status),
  ).length;

  return (
    <section
      aria-labelledby="lecture-list-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="lecture-list-heading"
          className="text-caption text-muted-foreground"
        >
          {pluralize(lectures.length, "lecture")}
          {processing > 0 && ` · ${processing} processing`}
        </h2>
        {processing > 0 && (
          <AutoRefresh label="Updating automatically while lectures are processing" />
        )}
      </div>
      <div className="overflow-hidden rounded-xl border bg-card shadow-xs dark:shadow-none">
        <div
          aria-hidden
          className={`hidden border-b bg-muted/40 px-5 py-2.5 text-xs font-medium text-muted-foreground lg:grid ${COLUMNS}`}
        >
          <span>Lecture</span>
          <span>Status</span>
          <span className="text-right">Questions</span>
          <span className="text-right">Attempts</span>
          <span>Accuracy</span>
          <span>Updated</span>
          <span />
        </div>
        <ul className="divide-y">
          {lectures.map((lecture) => (
            <LectureRow key={lecture.lecture_id} lecture={lecture} />
          ))}
        </ul>
      </div>
    </section>
  );
}

export function LectureListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading lectures…</span>
      <Skeleton className="h-5 w-24" />
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="hidden h-10 border-b bg-muted/40 lg:block" />
        <div className="divide-y">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className={`grid gap-3 px-4 py-4 lg:items-center lg:px-5 ${COLUMNS}`}
            >
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-5 w-64 max-w-full" />
              </div>
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-4 w-10 lg:ml-auto" />
              <Skeleton className="h-4 w-10 lg:ml-auto" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
