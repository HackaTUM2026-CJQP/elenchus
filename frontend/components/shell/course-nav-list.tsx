"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  BookOpenIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  Loader2Icon,
  ToggleLeftIcon,
} from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";

import {
  courseSettingsHref,
  lectureIdFromPath,
  type NavCourse,
} from "@/lib/course-nav";

/** Small courses lists start expanded; longer ones only show the open one. */
const EXPAND_ALL_UP_TO = 3;

function CourseItem({
  course,
  activeLectureId,
  defaultOpen,
}: {
  course: NavCourse;
  activeLectureId: number | null;
  defaultOpen: boolean;
}) {
  const {
    setOpenMobile,
    state,
    isMobile,
    setOpen: setSidebarOpen,
  } = useSidebar();
  const iconsOnly = state === "collapsed" && !isMobile;
  const containsActive = course.lectures.some(
    (lecture) => lecture.tumStreamId === activeLectureId,
  );
  const [open, setOpen] = useState(defaultOpen || containsActive);
  // Open the course when one of its lectures becomes the current page.
  const [wasActive, setWasActive] = useState(containsActive);
  if (containsActive !== wasActive) {
    setWasActive(containsActive);
    if (containsActive) {
      setOpen(true);
    }
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        // With the sidebar collapsed to icons, a course icon expands the
        // sidebar and shows the course's lectures.
        if (iconsOnly) {
          setSidebarOpen(true);
          setOpen(true);
        } else {
          setOpen(next);
        }
      }}
      className="group/collapsible"
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger
        render={
          <SidebarMenuButton
            tooltip={
              course.quizzesEnabled
                ? course.name
                : `${course.name} (quizzes off)`
            }
            title={course.name}
            className="text-sidebar-foreground"
          />
        }
      >
        <BookOpenIcon aria-hidden />
        <span className="min-w-0 flex-1 truncate">{course.name}</span>
        {!course.quizzesEnabled && (
          <>
            <span
              aria-hidden
              className="shrink-0 rounded-sm bg-white/10 px-1.5 text-[0.6875rem] leading-4 font-medium text-sidebar-muted"
            >
              Off
            </span>
            <span className="sr-only">, quizzes off</span>
          </>
        )}
        <ChevronRightIcon
          aria-hidden
          className="ml-auto text-sidebar-muted transition-transform duration-200 group-data-open/collapsible:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <SidebarMenuSub className="mr-0 pr-0">
          {!course.quizzesEnabled && (
            <SidebarMenuSubItem>
              <SidebarMenuSubButton
                size="sm"
                className="h-7 text-sidebar-muted hover:text-sidebar-accent-foreground [&>svg]:text-sidebar-muted"
                render={
                  <Link
                    href={courseSettingsHref(course.id)}
                    onClick={() => setOpenMobile(false)}
                  />
                }
              >
                <ToggleLeftIcon aria-hidden />
                <span>Quizzes are off: manage</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          )}
          {course.lectures.map((lecture) => {
            const active = lecture.tumStreamId === activeLectureId;
            return (
              <SidebarMenuSubItem key={lecture.tumStreamId}>
                <SidebarMenuSubButton
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  title={lecture.title}
                  className="h-8 text-sidebar-foreground data-active:bg-sidebar-primary data-active:font-medium data-active:text-sidebar-primary-foreground data-active:hover:bg-sidebar-primary"
                  render={
                    <Link
                      href={`/lectures/${lecture.tumStreamId}`}
                      onClick={() => setOpenMobile(false)}
                    />
                  }
                >
                  <span className="min-w-0 flex-1 truncate">
                    {lecture.title}
                  </span>
                  {lecture.processing && (
                    <Loader2Icon
                      aria-label="Processing"
                      className="ml-auto animate-spin text-sidebar-muted motion-reduce:animate-none"
                    />
                  )}
                  {lecture.failed && (
                    <CircleAlertIcon
                      aria-label="Processing failed"
                      className="ml-auto text-sidebar-muted"
                    />
                  )}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The courses group of the sidebar; highlights the lecture that is open. */
export function CourseNavList({ courses }: { courses: NavCourse[] }) {
  const pathname = usePathname();
  const activeLectureId = lectureIdFromPath(pathname);

  if (courses.length === 0) {
    return (
      <p className="px-2 py-1 text-caption text-sidebar-muted group-data-[collapsible=icon]:hidden">
        Imported lectures appear here.
      </p>
    );
  }

  return (
    <SidebarMenu className="gap-0.5">
      {courses.map((course) => (
        <CourseItem
          key={course.id}
          course={course}
          activeLectureId={activeLectureId}
          defaultOpen={courses.length <= EXPAND_ALL_UP_TO}
        />
      ))}
    </SidebarMenu>
  );
}
