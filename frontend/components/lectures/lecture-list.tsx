import { VideoIcon } from "lucide-react";

import { AutoRefresh } from "@/components/auto-refresh";
import { ErrorState } from "@/components/error-state";
import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import { LectureCard } from "@/components/lectures/lecture-card";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import { getLectures } from "@/lib/backend";
import { pluralize } from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";

export async function LectureList() {
  const result = await getLectures();
  if (!result.ok) {
    return (
      <ErrorState title="Couldn't load the lectures" message={result.message} />
    );
  }

  const lectures = result.data;
  if (lectures.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted">
          <VideoIcon className="size-6 text-muted-foreground" aria-hidden />
        </span>
        <div className="flex max-w-md flex-col gap-1">
          <h2 className="font-medium">No lectures yet</h2>
          <p className="text-sm text-muted-foreground">
            Import a TUM Live recording to generate its active-recall questions.
            Lectures that students open with the extension appear here too.
          </p>
        </div>
        <ImportLectureDialog />
      </div>
    );
  }

  const processing = lectures.filter((lecture) =>
    isProcessing(lecture.status),
  ).length;

  return (
    <section
      aria-labelledby="lecture-list-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lecture-list-heading" className="text-sm text-muted-foreground">
          {pluralize(lectures.length, "lecture")}
          {processing > 0 && ` · ${processing} processing`}
        </h2>
        {processing > 0 && (
          <AutoRefresh label="Updating automatically while lectures are processing" />
        )}
      </div>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {lectures.map((lecture) => (
          <li key={lecture.lecture_id} className="grid">
            <LectureCard lecture={lecture} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LectureListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading lectures…</span>
      <Skeleton className="h-4 w-32" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <Card key={index}>
            <CardHeader className="gap-2">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-5 w-3/4" />
            </CardHeader>
            <CardContent className="grid grid-cols-3 gap-3">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
