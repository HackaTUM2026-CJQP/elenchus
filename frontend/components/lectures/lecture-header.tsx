import Link from "next/link";

import {
  ExternalLinkIcon,
  PlusIcon,
  ToggleLeftIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { AutoRefresh } from "@/components/auto-refresh";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { QuestionFormDialog } from "@/components/questions/question-form-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";

import type { LectureSummary } from "@/lib/api-client";
import { courseSettingsHref } from "@/lib/course-nav";
import { formatTerm, formatTimestamp, tumLiveUrl } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";
import { cn } from "@/lib/utils";

function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `${minutes} min`;
  }
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** "2 h 10 min recording in English. The lecture starts at 25:35, …" */
function describeRecording(lecture: LectureSummary): string {
  const language = lecture.detected_language === "de" ? "German" : "English";
  const length =
    lecture.duration_sec !== null
      ? `${formatDuration(lecture.duration_sec)} recording in ${language}.`
      : `Recording in ${language}.`;
  const start =
    lecture.speech_start_sec > 0
      ? ` The lecture starts at ${formatTimestamp(lecture.speech_start_sec)}; quizzes skip the silence before it.`
      : "";
  return length + start;
}

export function LectureHeader({ lecture }: { lecture: LectureSummary }) {
  const term = formatTerm(lecture.course);

  return (
    <header className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-8">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
              <span className="font-medium">{lecture.course.name}</span>
              {term && <span>{term}</span>}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-balance break-words sm:text-[1.75rem] sm:leading-9">
              {lecture.title}
            </h1>
          </div>
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            {describeRecording(lecture)}
          </p>
          {lecture.status !== "completed" && (
            <LectureStatusBadge
              status={lecture.status}
              className="h-6 w-fit px-2"
            />
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <a
            href={tumLiveUrl(lecture.course.slug, lecture.tum_stream_id)}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
          >
            Open in TUM Live
            <ExternalLinkIcon data-icon="inline-end" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          <QuestionFormDialog
            mode="create"
            tumStreamId={lecture.tum_stream_id}
            trigger={
              <Button size="lg">
                <PlusIcon data-icon="inline-start" aria-hidden />
                Add question
              </Button>
            }
          />
        </div>
      </div>

      {!lecture.course.allowed_for_processing && (
        <Alert role="status">
          <ToggleLeftIcon aria-hidden />
          <AlertTitle>Quizzes are off for this course</AlertTitle>
          <AlertDescription>
            Students don&apos;t see this lecture&apos;s questions.{" "}
            <Link href={courseSettingsHref(lecture.course.id)}>
              Turn quizzes on
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {lecture.status === "failed" && (
        <Alert variant="destructive">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle>Processing failed</AlertTitle>
          <AlertDescription>
            {lecture.error_message ?? "The backend reported no reason."} Import
            the lecture again from the overview to retry; finished parts are
            kept.
          </AlertDescription>
        </Alert>
      )}

      {isProcessing(lecture.status) && (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <ProcessingProgress lecture={lecture} />
          <AutoRefresh label="New questions appear automatically as chunks finish" />
        </div>
      )}
    </header>
  );
}
