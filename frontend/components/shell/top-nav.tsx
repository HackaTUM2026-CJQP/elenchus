import { Suspense } from "react";
import Link from "next/link";

import { GraduationCapIcon, LibraryBigIcon } from "lucide-react";

import {
  BreadcrumbFallback,
  BreadcrumbTrail,
} from "@/components/shell/breadcrumb-trail";
import { TopNavLink } from "@/components/shell/top-nav-link";
import { ThemeToggle } from "@/components/theme-toggle";

import { getLectures } from "@/lib/backend";
import { buildCourseNav } from "@/lib/course-nav";

async function Trail() {
  const result = await getLectures();
  return (
    <BreadcrumbTrail courses={result.ok ? buildCourseNav(result.data) : []} />
  );
}

/**
 * The TUM dark blue bar on top of every page: the app's name (home), where
 * you are (lectures / course / lecture), the courses page (quizzes on or off
 * per course) and the dark mode switch.
 */
export function TopNav() {
  return (
    <header className="sticky top-0 z-40 bg-topbar text-topbar-foreground shadow-sm">
      <div className="mx-auto flex h-14 w-full max-w-312 items-center gap-3 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="-ml-1 flex shrink-0 items-center gap-2.5 rounded-lg p-1 outline-none focus-visible:ring-3 focus-visible:ring-white/40"
        >
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground"
          >
            <GraduationCapIcon className="size-4" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-sm font-semibold tracking-tight">
              Active Recall
            </span>
            <span className="mt-0.5 text-[0.6875rem] text-topbar-muted max-sm:hidden">
              TUM Live · Lecturers
            </span>
          </span>
        </Link>
        <span aria-hidden className="h-5 w-px shrink-0 bg-white/15" />
        <div className="min-w-0 flex-1">
          <Suspense fallback={<BreadcrumbFallback />}>
            <Trail />
          </Suspense>
        </div>
        <TopNavLink href="/courses">
          <LibraryBigIcon aria-hidden />
          <span className="max-sm:sr-only">Courses</span>
        </TopNavLink>
        <ThemeToggle className="text-white/75 hover:bg-white/10 hover:text-white focus-visible:ring-white/40" />
      </div>
    </header>
  );
}
