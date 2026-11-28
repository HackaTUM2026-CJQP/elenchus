import { Suspense } from "react";

import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import {
  LectureList,
  LectureListSkeleton,
} from "@/components/lectures/lecture-list";

export default function HomePage() {
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9">
            Lectures
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Review the AI-generated quiz questions of your TUM Live lectures,
            verify or pin the important ones and see where students struggle.
            All statistics are anonymous.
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
