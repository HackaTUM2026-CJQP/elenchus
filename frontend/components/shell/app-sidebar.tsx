import { Suspense } from "react";
import Link from "next/link";

import { ListChecksIcon, ShieldCheckIcon } from "lucide-react";

import { CourseNavList } from "@/components/shell/course-nav-list";
import { CoursesNavItem } from "@/components/shell/courses-nav-item";
import { NeedsAttentionNavItem } from "@/components/shell/needs-attention-nav-item";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar";

import { getLectures, getNeedsAttention } from "@/lib/backend";
import { buildCourseNav } from "@/lib/course-nav";

async function NeedsAttentionNav() {
  const result = await getNeedsAttention();
  return (
    <NeedsAttentionNavItem count={result.ok ? result.data.length : null} />
  );
}

async function CourseNav() {
  const result = await getLectures();
  if (!result.ok) {
    return (
      <p className="px-2 py-1 text-caption text-sidebar-muted group-data-[collapsible=icon]:hidden">
        Couldn&apos;t load the courses.
      </p>
    );
  }
  return <CourseNavList courses={buildCourseNav(result.data)} />;
}

function CourseNavSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {Array.from({ length: 3 }, (_, index) => (
        <SidebarMenuSkeleton
          key={index}
          showIcon
          className="*:data-[sidebar=menu-skeleton-icon]:bg-white/10 *:data-[sidebar=menu-skeleton-text]:bg-white/10"
        />
      ))}
    </div>
  );
}

/**
 * The TUM navy sidebar: the questions that need attention, the courses page
 * (quizzes on or off per course), every course with its lectures, and the
 * display settings. Collapses to icons on desktop and
 * becomes a sheet on phones.
 */
export function AppSidebar() {
  return (
    <Sidebar collapsible="icon" className="border-r-0">
      <SidebarHeader className="px-2 pt-3 pb-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              className="hover:bg-sidebar-accent"
              render={<Link href="/" />}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <ListChecksIcon className="size-4" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 leading-none">
                <span className="truncate text-[0.9375rem] font-semibold text-white">
                  Active Recall
                </span>
                <span className="truncate text-xs text-sidebar-muted">
                  TUM Live · Lecturers
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <Suspense fallback={<NeedsAttentionNavItem count={null} />}>
              <NeedsAttentionNav />
            </Suspense>
            <CoursesNavItem />
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-muted">
            Lectures
          </SidebarGroupLabel>
          <Suspense fallback={<CourseNavSkeleton />}>
            <CourseNav />
          </Suspense>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="gap-3 pb-3">
        <p className="flex items-center gap-2 px-2 text-caption text-sidebar-muted group-data-[collapsible=icon]:hidden">
          <ShieldCheckIcon className="size-4 shrink-0" aria-hidden />
          Anonymous statistics, GDPR
        </p>
        <SidebarSeparator className="mx-0 group-data-[collapsible=icon]:hidden" />
        <SidebarMenu>
          <SidebarMenuItem>
            <ThemeToggle />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
