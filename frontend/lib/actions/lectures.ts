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

export type UploadSlidesState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "success"; pages: number };

/** Stores the text of a slide PDF as extra context for the lecture. */
function storeSlides(tumStreamId: number, pdf: File) {
  return settle<SlidesPdfOut>(
    api.lectures.uploadSlidesPdf(
      { tum_stream_id: tumStreamId, uploadSlidesPdf: { file: pdf } },
      { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) },
    ),
  );
}

/** Reads the PDF of a form and checks it the way the backend does. */
function readPdf(
  formData: FormData,
): { ok: true; pdf: File | null } | { ok: false; message: string } {
  const slides = formData.get("slides");
  const pdf = slides instanceof File && slides.size > 0 ? slides : null;
  if (pdf && !isPdfFile(pdf)) {
    return { ok: false, message: "The slides must be a PDF file." };
  }
  if (pdf && pdf.size > MAX_SLIDES_BYTES) {
    return { ok: false, message: "The PDF must be 25 MB or smaller." };
  }
  return { ok: true, pdf };
}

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

  const slides = readPdf(formData);
  if (!slides.ok) {
    return { status: "error", message: slides.message };
  }
  const pdf = slides.pdf;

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
    const upload = await storeSlides(ingest.data.tum_stream_id, pdf);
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

/**
 * Attaches the slide PDF to a lecture that is already imported, the same
 * upload the import dialog does. Uploading again replaces the slides.
 */
export async function uploadLectureSlides(
  _previous: UploadSlidesState,
  formData: FormData,
): Promise<UploadSlidesState> {
  const tumStreamId = Number(formData.get("tum_stream_id"));
  if (!Number.isSafeInteger(tumStreamId) || tumStreamId <= 0) {
    return { status: "error", message: "Unknown lecture." };
  }
  const slides = readPdf(formData);
  if (!slides.ok) {
    return { status: "error", message: slides.message };
  }
  if (!slides.pdf) {
    return { status: "error", message: "Choose the slide PDF to upload." };
  }
  const upload = await storeSlides(tumStreamId, slides.pdf);
  if (!upload.ok) {
    return { status: "error", message: upload.message };
  }
  refresh();
  return { status: "success", pages: upload.data.pages };
}
