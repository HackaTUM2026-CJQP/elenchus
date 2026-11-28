import Link from "next/link";

import {
  ArrowRightIcon,
  ExternalLinkIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { LectureStatusBadge } from "@/components/lectures/lecture-status-badge";
import { ProcessingProgress } from "@/components/lectures/processing-progress";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { accuracyTextClass } from "@/lib/accuracy";
import type { LectureSummary } from "@/lib/api-client";
import {
  formatDate,
  formatPercent,
  formatTimestamp,
  tumLiveUrl,
} from "@/lib/format";

function Stat({
  label,
  value,
  hint,
  valueClassName,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`text-lg font-semibold tabular-nums ${valueClassName ?? ""}`}
      >
        {value}
      </dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

export function LectureCard({ lecture }: { lecture: LectureSummary }) {
  const href = `/lectures/${lecture.tum_stream_id}`;
  const term =
    lecture.course.term && lecture.course.year
      ? `${lecture.course.term === "W" ? "WiSe" : "SoSe"} ${lecture.course.year}`
      : null;
  const inactive = lecture.question_count - lecture.active_question_count;

  return (
    <Card className="transition-shadow hover:ring-foreground/20">
      <CardHeader>
        <CardDescription className="line-clamp-1">
          {lecture.course.name}
          {term && <span> · {term}</span>}
        </CardDescription>
        <CardTitle className="line-clamp-2 text-base">
          <Link
            href={href}
            className="rounded-sm hover:underline hover:underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {lecture.title}
          </Link>
        </CardTitle>
        <CardAction className="flex flex-col items-end gap-1.5">
          <LectureStatusBadge status={lecture.status} />
          <Badge variant="outline" title="Detected lecture language">
            {lecture.detected_language.toUpperCase()}
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-4">
        {lecture.status === "failed" && (
          <div
            role="alert"
            className="flex gap-2 rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive"
          >
            <TriangleAlertIcon
              className="mt-px size-3.5 shrink-0"
              aria-hidden
            />
            <p className="line-clamp-4">
              {lecture.error_message ??
                "Processing failed for an unknown reason."}
            </p>
          </div>
        )}

        <ProcessingProgress lecture={lecture} />

        <dl className="mt-auto grid grid-cols-3 gap-3">
          <Stat
            label="Questions"
            value={String(lecture.active_question_count)}
            hint={inactive > 0 ? `+${inactive} hidden` : undefined}
          />
          <Stat
            label="Avg. accuracy"
            value={formatPercent(lecture.avg_accuracy)}
            valueClassName={accuracyTextClass(lecture.avg_accuracy)}
          />
          <Stat label="Attempts" value={String(lecture.total_attempts)} />
        </dl>
      </CardContent>

      <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        <span>
          {lecture.duration_sec !== null
            ? `${formatTimestamp(lecture.duration_sec)} · `
            : ""}
          <time dateTime={lecture.created_at}>
            Imported {formatDate(lecture.created_at)}
          </time>
        </span>
        <span className="flex items-center gap-3 whitespace-nowrap">
          <a
            href={tumLiveUrl(lecture.course.slug, lecture.tum_stream_id)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            aria-label={`Open “${lecture.title}” on TUM Live (opens in a new tab)`}
          >
            TUM Live
            <ExternalLinkIcon className="size-3" aria-hidden />
          </a>
          <Link
            href={href}
            className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground hover:underline hover:underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            aria-label={`Open the dashboard of “${lecture.title}”`}
          >
            Details
            <ArrowRightIcon className="size-3" aria-hidden />
          </Link>
        </span>
      </CardFooter>
    </Card>
  );
}
