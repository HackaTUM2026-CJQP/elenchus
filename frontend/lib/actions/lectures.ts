"use server";

import { refresh } from "next/cache";

import type { IngestResponse, SlidesPdfOut } from "@/lib/api-client";
import { api, settle, WRITE_TIMEOUT_MS } from "@/lib/backend";
import type { LectureStatus } from "@/lib/lecture-status";
import { isPdfFile, MAX_SLIDES_BYTES } from "@/lib/slides";
import { parseTumLiveUrl, TUM_LIVE_URL_HINT } from "@/lib/tum-live";

export type ImportLectureState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "success";
      tumStreamId: number;
      lectureStatus: LectureStatus;
      alreadyKnown: boolean;
      slidesPages: number | null;
    };

/**
 * Imports a TUM Live recording (idempotent in the backend) and, when a PDF is
 * attached, stores its text as extra slide context for the lecture.
 */
export async function importLecture(
  _previous: ImportLectureState,
  formData: FormData,
): Promise<ImportLectureState> {
  const rawUrl = formData.get("lecture_url");
  const lectureUrl = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!parseTumLiveUrl(lectureUrl)) {
    return { status: "error", message: TUM_LIVE_URL_HINT };
  }

  const slides = formData.get("slides");
  const pdf = slides instanceof File && slides.size > 0 ? slides : null;
  if (pdf && !isPdfFile(pdf)) {
    return { status: "error", message: "The slides must be a PDF file." };
  }
  if (pdf && pdf.size > MAX_SLIDES_BYTES) {
    return { status: "error", message: "The PDF must be 25 MB or smaller." };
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

  let slidesPages: number | null = null;
  if (pdf) {
    const upload = await settle<SlidesPdfOut>(
      api.lectures.uploadSlidesPdf(
        {
          tum_stream_id: ingest.data.tum_stream_id,
          uploadSlidesPdf: { file: pdf },
        },
        { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) },
      ),
    );
    if (!upload.ok) {
      refresh();
      return {
        status: "error",
        message: `The lecture was imported, but the slides were not: ${upload.message} Submit again to retry the upload.`,
      };
    }
    slidesPages = upload.data.pages;
  }

  refresh();
  return {
    status: "success",
    tumStreamId: ingest.data.tum_stream_id,
    lectureStatus: ingest.data.status,
    alreadyKnown: ingest.data.already_known,
    slidesPages,
  };
}
