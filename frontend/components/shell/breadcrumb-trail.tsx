"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

import { lectureIdFromPath, type NavCourse } from "@/lib/course-nav";

/**
 * Where you are: "Needs attention" on the home page, "Courses" on the courses
 * page, course / lecture on a lecture page, and a way home everywhere else.
 */
export function BreadcrumbTrail({ courses }: { courses: NavCourse[] }) {
  const pathname = usePathname();
  const lectureId = lectureIdFromPath(pathname);
  const course =
    lectureId === null
      ? null
      : (courses.find((entry) =>
          entry.lectures.some((lecture) => lecture.tumStreamId === lectureId),
        ) ?? null);
  const lecture =
    course?.lectures.find((entry) => entry.tumStreamId === lectureId) ?? null;

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {course && lecture ? (
          <>
            <BreadcrumbItem className="min-w-0 max-md:hidden">
              <span className="truncate" title={course.name}>
                {course.name}
              </span>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-md:hidden" />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="truncate" title={lecture.title}>
                {lecture.title}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </>
        ) : pathname === "/courses" ? (
          <BreadcrumbItem>
            <BreadcrumbPage>Courses</BreadcrumbPage>
          </BreadcrumbItem>
        ) : (
          <BreadcrumbItem>
            {pathname === "/" ? (
              <BreadcrumbPage>Needs attention</BreadcrumbPage>
            ) : (
              <BreadcrumbLink render={<Link href="/" />}>
                Needs attention
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** Shown until the courses are loaded. */
export function BreadcrumbFallback() {
  return <BreadcrumbTrail courses={[]} />;
}
