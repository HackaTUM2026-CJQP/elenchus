"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/** A page link in the top bar, marked while that page is open. */
export function TopNavLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const active = usePathname() === href;
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-white/40 [&_svg]:size-4",
        active
          ? "bg-white/12 text-topbar-foreground"
          : "text-topbar-foreground/75 hover:bg-white/10 hover:text-topbar-foreground",
      )}
    >
      {children}
    </Link>
  );
}
