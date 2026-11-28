import Link from "next/link";

import { SearchXIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

import { cn } from "@/lib/utils";

export default function LectureNotFound() {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted">
        <SearchXIcon className="size-6 text-muted-foreground" aria-hidden />
      </span>
      <div className="flex max-w-md flex-col gap-1">
        <h1 className="font-medium">Lecture not found</h1>
        <p className="text-sm text-muted-foreground">
          This lecture hasn&apos;t been imported yet. Import it from the
          overview with its TUM Live link.
        </p>
      </div>
      <Link href="/" className={cn(buttonVariants({ variant: "outline" }))}>
        Back to all lectures
      </Link>
    </div>
  );
}
