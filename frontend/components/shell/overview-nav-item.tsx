"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { LayoutDashboardIcon } from "lucide-react";

import {
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

export function OverviewNavItem() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const active = pathname === "/";

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip="Overview"
        className="text-sidebar-foreground data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground data-active:hover:bg-sidebar-primary"
        render={
          <Link
            href="/"
            aria-current={active ? "page" : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        <LayoutDashboardIcon aria-hidden />
        <span>Overview</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
