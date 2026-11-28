import Link from "next/link";

import {
  ArrowLeftIcon,
  ClockIcon,
  ExternalLinkIcon,
  LanguagesIcon,
  PlayIcon,
  PlusIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";

import { AutoRefresh } from "@/components/auto-refresh";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { QuestionFormDialog } from "@/components/questions/question-form-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";

import type { LectureSummary } from "@/lib/api-client";
import { formatTerm, formatTimestamp, tumLiveUrl } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";
import { cn } from "@/lib/utils";

function Chip({
  icon: Icon,
  children,
  title,
}: {
  icon: LucideIcon;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <Badge
      variant="outline"
      title={title}
      className="h-6 gap-1.5 px-2 text-muted-foreground"
    >
      <Icon data-icon="inline-start" aria-hidden />
      <span className="text-foreground">{children}</span>
    </Badge>
  );
}

export function LectureHeader({ lecture }: { lecture: LectureSummary }) {
  const term = formatTerm(lecture.course);

  return (
    <header className="flex flex-col gap-6">
      <Link
        href="/"
        className="-ml-1 inline-flex w-fit items-center gap-1.5 rounded-md px-1 py-0.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ArrowLeftIcon className="size-4" aria-hidden />
        All lectures
      </Link>

      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-8">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm font-medium text-muted-foreground">
              {lecture.course.name}
              {term && <span className="font-normal"> · {term}</span>}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-balance break-words sm:text-[1.75rem] sm:leading-9">
              {lecture.title}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LectureStatusBadge status={lecture.status} className="h-6 px-2" />
            <Chip icon={LanguagesIcon} title="Detected lecture language">
              {lecture.detected_language === "de" ? "German" : "English"}
            </Chip>
            {lecture.duration_sec !== null && (
              <Chip icon={ClockIcon} title="Length of the recording">
                {formatTimestamp(lecture.duration_sec)}
              </Chip>
            )}
            {lecture.speech_start_sec > 0 && (
              <Chip
                icon={PlayIcon}
                title="Dead air before the lecture is skipped"
              >
                Starts at {formatTimestamp(lecture.speech_start_sec)}
              </Chip>
            )}
          </div>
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
