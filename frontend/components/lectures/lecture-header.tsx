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
import { PageHeader } from "@/components/section-card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";

import type { LectureSummary } from "@/lib/api-client";
import { courseSettingsHref } from "@/lib/course-nav";
import { formatTerm, tumLiveUrl } from "@/lib/format";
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

/** "2 h 10 min recording in English." */
function describeRecording(lecture: LectureSummary): string {
  const language = lecture.detected_language === "de" ? "German" : "English";
  return lecture.duration_sec !== null
    ? `${formatDuration(lecture.duration_sec)} recording in ${language}.`
    : `Recording in ${language}.`;
}

export function LectureHeader({ lecture }: { lecture: LectureSummary }) {
  const term = formatTerm(lecture.course);

  return (
    <header className="flex flex-col gap-5">
      <PageHeader
        context={
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground/80">
              {lecture.course.name}
            </span>
            {term && <>, {term}</>}
          </p>
        }
        title={lecture.title}
        description={describeRecording(lecture)}
        actions={
          <>
            <a
              href={tumLiveUrl(lecture.course.slug, lecture.tum_stream_id)}
              target="_blank"
              rel="noreferrer"
              className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
            >
              <ExternalLinkIcon data-icon="inline-start" aria-hidden />
              Open in TUM Live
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
          </>
        }
      />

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

      {lecture.status !== "completed" && (
        <LectureStatusBadge
          status={lecture.status}
          className="-mt-1 h-6 w-fit px-2"
        />
      )}

      {lecture.status === "failed" && (
        <Alert variant="destructive">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle>Processing failed</AlertTitle>
          <AlertDescription>
            {lecture.error_message ?? "The backend reported no reason."} Import
            the lecture again to retry; finished parts are kept.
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
