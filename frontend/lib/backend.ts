import "server-only";

import { cache } from "react";
import { connection } from "next/server";

import { backendBaseUrl } from "@/hey-api";

import {
  ApiClient,
  type AnalyticsOut,
  type CourseOverview,
  type LectureSummary,
  type QuestionWithStats,
} from "@/lib/api-client";
import type { FlaggedQuestion } from "@/lib/needs-attention";

/** Reads should feel instant; give up quickly so the page can show an error. */
export const READ_TIMEOUT_MS = 15_000;
/** Ingest resolves the recording with TUM Live; uploads carry up to 25 MB. */
export const WRITE_TIMEOUT_MS = 120_000;

export const api = new ApiClient();

export type Result<T> =
  { ok: true; data: T } | { ok: false; status: number | null; message: string };

type SdkResult = {
  data?: unknown;
  error?: unknown;
  response?: Response;
};

function describeDetail(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim() !== "") {
    return detail;
  }
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (item && typeof item === "object" && "msg" in item) {
          const loc =
            "loc" in item && Array.isArray(item.loc)
              ? item.loc.filter((part: unknown) => part !== "body").join(".")
              : "";
          return loc ? `${loc}: ${String(item.msg)}` : String(item.msg);
        }
        return null;
      })
      .filter((message): message is string => message !== null);
    return messages.length > 0 ? messages.join("; ") : null;
  }
  return null;
}

/** Turns whatever the SDK reports as an error into one readable sentence. */
export function describeError(error: unknown, status: number | null): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return `The backend at ${backendBaseUrl()} did not answer in time.`;
    }
    return `The backend at ${backendBaseUrl()} is not reachable. Is it running?`;
  }
  if (error && typeof error === "object" && "detail" in error) {
    const detail = describeDetail(error.detail);
    if (detail) {
      return detail;
    }
  }
  if (typeof error === "string" && error.trim() !== "" && error.length < 300) {
    return error;
  }
  if (status === 404) {
    return "Not found.";
  }
  return status
    ? `The backend answered with HTTP ${status}.`
    : "The request to the backend failed.";
}

/** Normalizes an SDK call (which never throws) into a `Result`. */
export async function settle<T>(
  request: Promise<SdkResult>,
): Promise<Result<T>> {
  try {
    const result = await request;
    if (result.error === undefined) {
      return { ok: true, data: result.data as T };
    }
    const status = result.response?.status ?? null;
    return { ok: false, status, message: describeError(result.error, status) };
  } catch (error) {
    return { ok: false, status: null, message: describeError(error, null) };
  }
}

function readOptions() {
  return { signal: AbortSignal.timeout(READ_TIMEOUT_MS) };
}

/**
 * All lectures, deduplicated per request: the sidebar, the breadcrumb and the
 * page share one call.
 */
export const getLectures = cache(async function getLectures(): Promise<
  Result<LectureSummary[]>
> {
  // Lecture data changes all the time: render at request time, never at build.
  await connection();
  return settle<LectureSummary[]>(api.lectures.listLectures(readOptions()));
});

/**
 * Every known course with its quiz switch, including courses without lectures
 * (a course appears once anyone tries to import one of its recordings).
 * Enabled courses come first, then by name.
 */
export const getCourses = cache(async function getCourses(): Promise<
  Result<CourseOverview[]>
> {
  await connection();
  return settle<CourseOverview[]>(api.courses.listCourses(readOptions()));
});

/**
 * Every question that needs attention, over all lectures that have answers.
 * Deduplicated per request: the sidebar's count and the page share one fetch.
 * Lectures whose analytics fail to load are left out, so one broken lecture
 * does not hide the others.
 */
export const getNeedsAttention = cache(
  async function getNeedsAttention(): Promise<Result<FlaggedQuestion[]>> {
    const lectures = await getLectures();
    if (!lectures.ok) {
      return lectures;
    }
    const answered = lectures.data.filter(
      (lecture) => lecture.total_attempts > 0,
    );
    const analytics = await Promise.all(
      answered.map((lecture) =>
        settle<AnalyticsOut>(
          api.analytics.getLectureAnalytics(
            { tum_stream_id: lecture.tum_stream_id },
            readOptions(),
          ),
        ),
      ),
    );
    const flagged = answered.flatMap((lecture, index) => {
      const result = analytics[index]!;
      if (!result.ok) {
        return [];
      }
      const byId = new Map(
        result.data.questions.map((question) => [
          question.question_id,
          question,
        ]),
      );
      return result.data.needs_attention.flatMap((item) => {
        const question = byId.get(item.question_id);
        return question ? [{ lecture, question }] : [];
      });
    });
    return { ok: true, data: flagged };
  },
);

export type LectureDashboard = {
  lecture: LectureSummary;
  questions: QuestionWithStats[];
  analytics: AnalyticsOut;
};

/**
 * Everything the lecture page needs, fetched in parallel and deduplicated per
 * request (the page and its metadata share it). Resolves to
 * `{ ok: true, data: null }` when the lecture does not exist.
 */
export const getLectureDashboard = cache(async function getLectureDashboard(
  tumStreamId: number,
): Promise<Result<LectureDashboard | null>> {
  await connection();
  const [lectures, questions, analytics] = await Promise.all([
    getLectures(),
    settle<QuestionWithStats[]>(
      api.questions.listLectureQuestions(
        { tum_stream_id: tumStreamId },
        readOptions(),
      ),
    ),
    settle<AnalyticsOut>(
      api.analytics.getLectureAnalytics(
        { tum_stream_id: tumStreamId },
        readOptions(),
      ),
    ),
  ]);

  if (!lectures.ok) {
    return lectures;
  }
  const lecture = lectures.data.find(
    (item) => item.tum_stream_id === tumStreamId,
  );
  if (!lecture) {
    return { ok: true, data: null };
  }
  if (!questions.ok) {
    return questions.status === 404 ? { ok: true, data: null } : questions;
  }
  if (!analytics.ok) {
    return analytics.status === 404 ? { ok: true, data: null } : analytics;
  }
  return {
    ok: true,
    data: { lecture, questions: questions.data, analytics: analytics.data },
  };
});
