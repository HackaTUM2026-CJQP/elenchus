import type { LectureSummary } from "@/lib/api-client";
import { formatTerm } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";

export type NavLecture = {
  tumStreamId: number;
  title: string;
  processing: boolean;
  failed: boolean;
};

export type NavCourse = {
  id: number;
  name: string;
  term: string | null;
  /** The lecturer enabled quizzes: students see them, recordings are processed. */
  quizzesEnabled: boolean;
  lectures: NavLecture[];
};

/**
 * Courses with their lectures, in the order the backend lists the lectures.
 * Only plain data, so it can be handed to Client Components.
 */
export function buildCourseNav(lectures: LectureSummary[]): NavCourse[] {
  const courses = new Map<number, NavCourse>();
  for (const lecture of lectures) {
    let course = courses.get(lecture.course.id);
    if (!course) {
      course = {
        id: lecture.course.id,
        name: lecture.course.name,
        term: formatTerm(lecture.course),
        quizzesEnabled: lecture.course.allowed_for_processing,
        lectures: [],
      };
      courses.set(lecture.course.id, course);
    }
    course.lectures.push({
      tumStreamId: lecture.tum_stream_id,
      title: lecture.title,
      processing: isProcessing(lecture.status),
      failed: lecture.status === "failed",
    });
  }
  return [...courses.values()];
}

/** Where a course's quiz switch is: its row on the courses page. */
export function courseSettingsHref(courseId: number): string {
  return `/courses#course-${courseId}`;
}

/** The lecture ID in `/lectures/<id>`, or null on any other page. */
export function lectureIdFromPath(pathname: string): number | null {
  const match = /^\/lectures\/(\d+)(?:\/|$)/.exec(pathname);
  return match ? Number(match[1]) : null;
}
