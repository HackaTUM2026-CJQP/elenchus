"use server";

import { refresh } from "next/cache";

import { setCourseQuizzes } from "@/lib/actions/courses";
import type { CourseOverview, IngestResponse } from "@/lib/api-client";
import { api, READ_TIMEOUT_MS, settle, WRITE_TIMEOUT_MS } from "@/lib/backend";
import type { LectureStatus } from "@/lib/lecture-status";
import { parseTumLiveUrl, TUM_LIVE_URL_HINT } from "@/lib/tum-live";

/** The backend refuses lectures of courses whose quizzes are off. */
const COURSE_NOT_ENABLED = 403;

export type ImportLectureState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "course_not_enabled";
      message: string;
      /** The recording's course, when the backend lists it. */
      course: { id: number; name: string } | null;
    }
  | {
      status: "success";
      tumStreamId: number;
      lectureStatus: LectureStatus;
      alreadyKnown: boolean;
      /** The course whose quizzes were turned on for this import. */
      enabledCourse: string | null;
    };

/**
 * The course a recording link points to. The backend stores a course as soon
 * as someone tries to import one of its lectures, under TUM Live's slug.
 */
async function findCourse(courseSlug: string): Promise<CourseOverview | null> {
  const courses = await settle<CourseOverview[]>(
    api.courses.listCourses({ signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
  );
  if (!courses.ok) {
    return null;
  }
  const slug = courseSlug.toLocaleLowerCase();
  return (
    courses.data.find((course) => course.slug.toLocaleLowerCase() === slug) ??
    null
  );
}

/**
 * Imports a TUM Live recording (idempotent in the backend). With
 * `enable_course` set, quizzes are first turned on for the recording's course:
 * the lecturer confirmed in the dialog that its recordings may be processed.
 */
export async function importLecture(
  _previous: ImportLectureState,
  formData: FormData,
): Promise<ImportLectureState> {
  const rawUrl = formData.get("lecture_url");
  const lectureUrl = typeof rawUrl === "string" ? rawUrl.trim() : "";
  const recording = parseTumLiveUrl(lectureUrl);
  if (!recording) {
    return { status: "error", message: TUM_LIVE_URL_HINT };
  }

  let enabledCourse: string | null = null;
  if (formData.get("enable_course") === "1") {
    const course = await findCourse(recording.courseSlug);
    if (!course) {
      return {
        status: "error",
        message:
          "Couldn't find this recording's course. Turn its quizzes on under Courses.",
      };
    }
    const enabled = await setCourseQuizzes(course.id, true);
    if (!enabled.ok) {
      return {
        status: "error",
        message: `Couldn't turn on quizzes: ${enabled.message}`,
      };
    }
    enabledCourse = enabled.course.name;
  }

  const ingest = await settle<IngestResponse>(
    api.lectures.ingestLecture(
      { ingestRequest: { lecture_url: lectureUrl } },
      { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) },
    ),
  );
  if (!ingest.ok) {
    if (ingest.status === COURSE_NOT_ENABLED) {
      const course = await findCourse(recording.courseSlug);
      return {
        status: "course_not_enabled",
        message: ingest.message,
        course: course ? { id: course.id, name: course.name } : null,
      };
    }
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
    enabledCourse,
  };
}
