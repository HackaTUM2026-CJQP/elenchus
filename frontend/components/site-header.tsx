import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-backdrop-filter:bg-background/70">
      <div className="mx-auto flex h-14 w-full max-w-312 items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="-ml-1 flex items-center gap-2.5 rounded-lg p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="flex items-baseline gap-2 leading-none">
            <span className="text-base font-semibold tracking-tight">
              Active Recall
            </span>
            <span className="text-caption text-muted-foreground">
              for TUM Live lecturers
            </span>
          </span>
        </Link>
        <ThemeToggle />
      </div>
    </header>
  );
}
