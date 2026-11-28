import { Suspense } from "react";

import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import { Overview, OverviewSkeleton } from "@/components/lectures/overview";
import { PageHeader } from "@/components/section-card";

export default function HomePage() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Overview"
        description="The quiz questions your students see in TUM Live, and how they answer them."
        actions={<ImportLectureDialog />}
      />
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview />
      </Suspense>
    </div>
  );
}
