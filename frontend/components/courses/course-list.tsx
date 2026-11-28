import { LibraryBigIcon } from "lucide-react";

import { CourseQuizSwitch } from "@/components/courses/course-quiz-switch";
import { ErrorState } from "@/components/error-state";
import { SectionCard } from "@/components/section-card";
import { Skeleton } from "@/components/ui/skeleton";

import type { CourseOverview } from "@/lib/api-client";
import { getCourses } from "@/lib/backend";
import { formatTerm, pluralize } from "@/lib/format";

const CONSENT =
  "Turning quizzes on means you agree that the course's recordings are transcribed and processed by AI to generate the questions.";

function CourseRow({ course }: { course: CourseOverview }) {
  const nameId = `course-${course.id}-name`;
  const term = formatTerm(course);
  const lectures =
    course.lecture_count === 0
      ? "No lectures yet"
      : pluralize(course.lecture_count, "lecture");

  return (
    <li
      id={`course-${course.id}`}
      className="flex scroll-mt-20 items-center gap-4 px-4 py-3.5 sm:px-5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p id={nameId} className="text-sm font-medium break-words">
          {course.name}
        </p>
        <p className="text-caption text-muted-foreground">
          {term ? `${term} · ${lectures}` : lectures}
        </p>
      </div>
      <CourseQuizSwitch
        courseId={course.id}
        courseName={course.name}
        enabled={course.allowed_for_processing}
        labelledBy={nameId}
      />
    </li>
  );
}

/** Every known course with its quiz switch, enabled ones first. */
export async function CourseList() {
  const courses = await getCourses();
  if (!courses.ok) {
    return (
      <ErrorState title="Couldn't load the courses" message={courses.message} />
    );
  }
  if (courses.data.length === 0) {
    return (
      <section className="flex flex-col items-center gap-4 rounded-xl border border-dashed bg-card px-6 py-14 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <LibraryBigIcon className="size-6" aria-hidden />
        </span>
        <div className="flex max-w-md flex-col gap-1.5">
          <h2 className="text-base font-semibold tracking-tight">
            No courses yet
          </h2>
          <p className="text-sm text-pretty text-muted-foreground">
            A course appears as soon as a student opens one of its recordings
            with the extension, or once you import one of its lectures.
          </p>
        </div>
      </section>
    );
  }

  const enabled = courses.data.filter(
    (course) => course.allowed_for_processing,
  ).length;

  return (
    <SectionCard
      id="courses"
      title="Quizzes per course"
      description={
        <>
          Quizzes are on for {enabled} of{" "}
          {pluralize(courses.data.length, "course")}. {CONSENT}
        </>
      }
    >
      <ul className="divide-y" aria-label="Courses">
        {courses.data.map((course) => (
          <CourseRow key={course.id} course={course} />
        ))}
      </ul>
    </SectionCard>
  );
}

export function CourseListSkeleton() {
  return (
    <div
      className="flex flex-col rounded-xl border bg-card"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading courses…</span>
      <div className="flex flex-col gap-2 border-b px-5 py-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      {Array.from({ length: 3 }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-5 py-4 last:border-0"
        >
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-full max-w-sm" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="h-[18px] w-8 rounded-full" />
        </div>
      ))}
    </div>
  );
}
