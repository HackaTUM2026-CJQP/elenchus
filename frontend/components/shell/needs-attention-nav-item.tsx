"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { FlagIcon } from "lucide-react";

import {
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

import { pluralize } from "@/lib/format";

/**
 * The home page's sidebar row. `count` is the number of questions that need
 * attention; null while it loads or when it could not be loaded.
 */
export function NeedsAttentionNavItem({ count }: { count: number | null }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const active = pathname === "/";
  const hasCount = count !== null && count > 0;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={hasCount ? `Needs attention (${count})` : "Needs attention"}
        className="text-sidebar-foreground data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground data-active:hover:bg-sidebar-primary"
        render={
          <Link
            href="/"
            aria-current={active ? "page" : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        <FlagIcon aria-hidden />
        <span>Needs attention</span>
        {hasCount && (
          <span className="sr-only">: {pluralize(count, "question")}</span>
        )}
      </SidebarMenuButton>
      {hasCount && (
        <SidebarMenuBadge
          aria-hidden
          className="rounded-full bg-accuracy-weak px-1.5 font-semibold text-sidebar peer-hover/menu-button:text-sidebar peer-data-active/menu-button:text-sidebar"
        >
          {count}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
