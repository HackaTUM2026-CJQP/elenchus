"use server";

import { refresh } from "next/cache";

import type { IngestResponse } from "@/lib/api-client";
import { api, settle, WRITE_TIMEOUT_MS } from "@/lib/backend";
import type { LectureStatus } from "@/lib/lecture-status";
import { parseTumLiveUrl, TUM_LIVE_URL_HINT } from "@/lib/tum-live";

export type ImportLectureState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "success";
      tumStreamId: number;
      lectureStatus: LectureStatus;
      alreadyKnown: boolean;
    };

/** Imports a TUM Live recording (idempotent in the backend). */
export async function importLecture(
  _previous: ImportLectureState,
  formData: FormData,
): Promise<ImportLectureState> {
  const rawUrl = formData.get("lecture_url");
  const lectureUrl = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!parseTumLiveUrl(lectureUrl)) {
    return { status: "error", message: TUM_LIVE_URL_HINT };
  }

  const ingest = await settle<IngestResponse>(
    api.lectures.ingestLecture(
      { ingestRequest: { lecture_url: lectureUrl } },
      { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) },
    ),
  );
  if (!ingest.ok) {
    return {
      status: "error",
      message:
        ingest.status === 404
          ? "TUM Live doesn't know this recording. Check the link."
          : ingest.message,
    };
  }

  refresh();
  return {
    status: "success",
    tumStreamId: ingest.data.tum_stream_id,
    lectureStatus: ingest.data.status,
    alreadyKnown: ingest.data.already_known,
  };
}
