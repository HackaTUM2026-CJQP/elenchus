import Link from "next/link";

import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { AutoRefresh } from "@/components/auto-refresh";
import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

import type { LectureSummary } from "@/lib/api-client";
import { formatTimestamp, tumLiveUrl } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";

export function LectureHeader({ lecture }: { lecture: LectureSummary }) {
  const term =
    lecture.course.term && lecture.course.year
      ? `${lecture.course.term === "W" ? "WiSe" : "SoSe"} ${lecture.course.year}`
      : null;

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/"
        className="inline-flex w-fit items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ArrowLeftIcon className="size-4" aria-hidden />
        All lectures
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {lecture.course.name}
            {term && <span> · {term}</span>}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight break-words">
            {lecture.title}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5">
            <LectureStatusBadge status={lecture.status} />
            <Badge variant="outline" title="Detected lecture language">
              {lecture.detected_language === "de" ? "German" : "English"}
            </Badge>
            {lecture.duration_sec !== null && (
              <Badge variant="outline">
                {formatTimestamp(lecture.duration_sec)} recording
              </Badge>
            )}
            {lecture.speech_start_sec > 0 && (
              <Badge
                variant="outline"
                title="Dead air before the lecture is skipped"
              >
                Lecture starts at {formatTimestamp(lecture.speech_start_sec)}
              </Badge>
            )}
          </div>
        </div>
        <a
          href={tumLiveUrl(lecture.course.slug, lecture.tum_stream_id)}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: "outline", className: "w-fit" })}
        >
          Open in TUM Live
          <ExternalLinkIcon data-icon="inline-end" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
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
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <ProcessingProgress lecture={lecture} />
          <AutoRefresh label="New questions appear automatically as chunks finish" />
        </div>
      )}
    </div>
  );
}
