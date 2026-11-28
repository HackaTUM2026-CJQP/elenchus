"use server";

import { refresh } from "next/cache";

import type { CourseOverview } from "@/lib/api-client";
import { api, READ_TIMEOUT_MS, settle } from "@/lib/backend";

export type CourseQuizzesResult =
  { ok: true; course: CourseOverview } | { ok: false; message: string };

/**
 * Turns quizzes on or off for a course. On means the lecturer agrees that the
 * course's recordings are transcribed and processed by AI. Off hides the
 * quizzes from students and stops processing that is still running; what was
 * generated so far stays in the dashboard.
 */
export async function setCourseQuizzes(
  courseId: number,
  enabled: boolean,
): Promise<CourseQuizzesResult> {
  if (
    !Number.isSafeInteger(courseId) ||
    courseId <= 0 ||
    typeof enabled !== "boolean"
  ) {
    return { ok: false, message: "Unknown course." };
  }
  const result = await settle<CourseOverview>(
    api.courses.updateCourse(
      {
        course_id: courseId,
        courseUpdate: { allowed_for_processing: enabled },
      },
      { signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
    ),
  );
  refresh();
  if (!result.ok) {
    return {
      ok: false,
      message:
        result.status === 404
          ? "This course doesn't exist anymore."
          : result.message,
    };
  }
  return { ok: true, course: result.data };
}
