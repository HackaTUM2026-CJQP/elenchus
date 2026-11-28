import type { LectureSummary } from "@/lib/api-client";
import { formatTimestamp } from "@/lib/format";
import { isProcessing, processingProgress } from "@/lib/lecture-status";

/** How far the backend got with transcribing and generating questions. */
export function ProcessingProgress({
  lecture,
}: {
  lecture: Pick<
    LectureSummary,
    | "status"
    | "processed_until_sec"
    | "speech_start_sec"
    | "speech_end_sec"
    | "tum_stream_id"
  >;
}) {
  if (!isProcessing(lecture.status)) {
    return null;
  }
  const progress = processingProgress(lecture);
  const label =
    lecture.status === "pending"
      ? "Waiting for the processing to start"
      : lecture.status === "processing_first_chunk"
        ? "Transcribing and generating the first quiz"
        : "First quiz ready, processing the rest";
  const detail =
    progress !== null && lecture.speech_end_sec !== null
      ? `${formatTimestamp(lecture.processed_until_sec)} of ${formatTimestamp(lecture.speech_end_sec)}`
      : null;
  const labelId = `processing-${lecture.tum_stream_id}`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-caption text-muted-foreground">
        <span id={labelId}>{label}</span>
        {detail && <span className="tabular-nums">{detail}</span>}
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={
          progress === null ? undefined : Math.round(progress * 100)
        }
        className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        {progress === null ? (
          <div className="absolute inset-y-0 w-1/3 animate-pulse rounded-full bg-primary/60" />
        ) : (
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500"
            style={{ width: `${Math.max(progress * 100, 3)}%` }}
          />
        )}
      </div>
    </div>
  );
}
