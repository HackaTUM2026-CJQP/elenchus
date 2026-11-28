import { Suspense } from "react";

import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import {
  LectureList,
  LectureListSkeleton,
} from "@/components/lectures/lecture-list";

export default function HomePage() {
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9">
            Lectures
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            The quiz questions your students see, and how they answer them.
          </p>
        </div>
        <ImportLectureDialog />
      </div>
      <Suspense fallback={<LectureListSkeleton />}>
        <LectureList />
      </Suspense>
    </div>
  );
}
