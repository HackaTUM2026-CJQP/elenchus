import { Suspense } from "react";

import {
  BreadcrumbFallback,
  BreadcrumbTrail,
} from "@/components/shell/breadcrumb-trail";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

import { getLectures } from "@/lib/backend";
import { buildCourseNav } from "@/lib/course-nav";

async function Trail() {
  const result = await getLectures();
  return (
    <BreadcrumbTrail courses={result.ok ? buildCourseNav(result.data) : []} />
  );
}

/** Sidebar toggle and where you are: Overview / course / lecture. */
export function TopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur supports-backdrop-filter:bg-background/70 sm:px-6">
      <SidebarTrigger className="-ml-1.5" />
      <Separator
        orientation="vertical"
        className="mr-1.5 data-vertical:h-4 data-vertical:self-auto"
      />
      <Suspense fallback={<BreadcrumbFallback />}>
        <Trail />
      </Suspense>
    </header>
  );
}
