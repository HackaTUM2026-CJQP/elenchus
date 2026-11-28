"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { LibraryBigIcon } from "lucide-react";

import {
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

/** The sidebar row of the courses page, where quizzes are turned on. */
export function CoursesNavItem() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const active = pathname === "/courses";

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip="Courses"
        className="text-sidebar-foreground data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground data-active:hover:bg-sidebar-primary"
        render={
          <Link
            href="/courses"
            aria-current={active ? "page" : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        <LibraryBigIcon aria-hidden />
        <span>Courses</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
