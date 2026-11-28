import { Suspense } from "react";
import type { Metadata } from "next";

import { ImportLectureDialog } from "@/components/lectures/import-lecture-dialog";
import {
  NeedsAttention,
  NeedsAttentionSkeleton,
} from "@/components/questions/needs-attention";
import { PageHeader } from "@/components/section-card";

import {
  NEEDS_ATTENTION_MIN_ANSWERS,
  NEEDS_ATTENTION_THRESHOLD,
} from "@/lib/accuracy";
import { formatPercent } from "@/lib/format";

export const metadata: Metadata = { title: "Needs attention" };

export default function HomePage() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Needs attention"
        description={`Questions that fewer than ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} of students answer correctly (from ${NEEDS_ATTENTION_MIN_ANSWERS} answers on), grouped by topic. Open one to see how students answered.`}
        actions={<ImportLectureDialog />}
      />
      <Suspense fallback={<NeedsAttentionSkeleton />}>
        <NeedsAttention />
      </Suspense>
    </div>
  );
}
