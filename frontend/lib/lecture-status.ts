import type { LectureSummary } from "@/lib/api-client";

export type LectureStatus = LectureSummary["status"];

export const STATUS_LABELS: Record<LectureStatus, string> = {
  pending: "Pending",
  processing_first_chunk: "Processing the first part",
  first_chunk_ready: "First quiz ready",
  completed: "Completed",
  failed: "Failed",
};

/** Statuses in which the backend is still working on the lecture. */
export function isProcessing(status: LectureStatus): boolean {
  return (
    status === "pending" ||
    status === "processing_first_chunk" ||
    status === "first_chunk_ready"
  );
}

/**
 * Share of the lecture's speech that is already processed (0..1), or null
 * when the length of the lecture is not known yet.
 */
export function processingProgress(
  lecture: Pick<
    LectureSummary,
    "status" | "processed_until_sec" | "speech_start_sec" | "speech_end_sec"
  >,
): number | null {
  if (lecture.status === "completed") {
    return 1;
  }
  const end = lecture.speech_end_sec;
  if (end === null || end <= lecture.speech_start_sec) {
    return null;
  }
  const done = lecture.processed_until_sec - lecture.speech_start_sec;
  const total = end - lecture.speech_start_sec;
  return Math.min(1, Math.max(0, done / total));
}
