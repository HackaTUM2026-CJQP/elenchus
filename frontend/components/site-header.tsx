import Link from "next/link";

import { GraduationCapIcon } from "lucide-react";

import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur supports-backdrop-filter:bg-background/60">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-md font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <GraduationCapIcon className="size-4" aria-hidden />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm">TUM Live Active Recall</span>
            <span className="text-xs text-muted-foreground">
              Lecturer dashboard
            </span>
          </span>
        </Link>
        <ThemeToggle />
      </div>
    </header>
  );
}
