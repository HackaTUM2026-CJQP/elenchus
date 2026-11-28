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

import {
  courseAnchor,
  lectureIdFromPath,
  type NavCourse,
} from "@/lib/course-nav";

/** Overview / course / lecture, following the current route. */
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
        <BreadcrumbItem className={lecture ? "max-sm:hidden" : undefined}>
          {pathname === "/" ? (
            <BreadcrumbPage>Overview</BreadcrumbPage>
          ) : (
            <BreadcrumbLink render={<Link href="/" />}>Overview</BreadcrumbLink>
          )}
        </BreadcrumbItem>
        {course && lecture && (
          <>
            <BreadcrumbSeparator className="max-sm:hidden" />
            <BreadcrumbItem className="min-w-0 max-md:hidden">
              <BreadcrumbLink
                className="truncate"
                title={course.name}
                render={<Link href={`/#${courseAnchor(course.id)}`} />}
              >
                {course.name}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-md:hidden" />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="truncate" title={lecture.title}>
                {lecture.title}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function BreadcrumbFallback() {
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink render={<Link href="/" />}>Overview</BreadcrumbLink>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
