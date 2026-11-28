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

const LINK = "text-white/70 hover:text-white";
const SEPARATOR = "text-white/35";

/**
 * Where you are, in the top bar: "Lectures" on the overview, "Courses" on
 * the courses page, and lectures / course / lecture on a lecture page.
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
      <BreadcrumbList className="flex-nowrap text-white/70">
        <BreadcrumbItem className="shrink-0">
          {pathname === "/" ? (
            <BreadcrumbPage className="font-medium text-white">
              Lectures
            </BreadcrumbPage>
          ) : (
            <BreadcrumbLink className={LINK} render={<Link href="/" />}>
              Lectures
            </BreadcrumbLink>
          )}
        </BreadcrumbItem>
        {pathname === "/courses" && (
          <>
            <BreadcrumbSeparator className={SEPARATOR} />
            <BreadcrumbItem>
              <BreadcrumbPage className="font-medium text-white">
                Courses
              </BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
        {course && lecture && (
          <>
            <BreadcrumbSeparator className={`${SEPARATOR} max-md:hidden`} />
            <BreadcrumbItem className="min-w-0 max-md:hidden">
              <span className="truncate" title={course.name}>
                {course.name}
              </span>
            </BreadcrumbItem>
            <BreadcrumbSeparator className={SEPARATOR} />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage
                className="truncate font-medium text-white"
                title={lecture.title}
              >
                {lecture.title}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** Shown until the lectures are loaded. */
export function BreadcrumbFallback() {
  return <BreadcrumbTrail courses={[]} />;
}
