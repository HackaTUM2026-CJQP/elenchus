import { Suspense } from "react";
import type { Metadata } from "next";

import {
  CourseList,
  CourseListSkeleton,
} from "@/components/courses/course-list";
import { PageHeader } from "@/components/section-card";

export const metadata: Metadata = { title: "Courses" };

export default function CoursesPage() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Courses"
        description="Students only get quizzes for courses you turn on. A course shows up here, turned off, as soon as a student opens one of its recordings with the extension or someone imports one of its lectures."
      />
      <Suspense fallback={<CourseListSkeleton />}>
        <CourseList />
      </Suspense>
    </div>
  );
}
