import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { KpiStrip } from "@/components/analytics/kpi-strip";
import { NeedsAttention } from "@/components/analytics/needs-attention";
import { StruggleChartCard } from "@/components/analytics/struggle-chart-card";
import { ErrorState } from "@/components/error-state";
import { LectureHeader } from "@/components/lectures/lecture-header";
import { QuestionBrowser } from "@/components/questions/question-browser";

import { getLectureDashboard } from "@/lib/backend";
import { parseStreamIdParam } from "@/lib/route-params";
import { groupByTopic } from "@/lib/topics";

type LecturePageProps = { params: Promise<{ tumStreamId: string }> };

export async function generateMetadata({
  params,
}: LecturePageProps): Promise<Metadata> {
  const tumStreamId = parseStreamIdParam((await params).tumStreamId);
  if (tumStreamId === null) {
    return { title: "Lecture not found" };
  }
  const result = await getLectureDashboard(tumStreamId);
  if (!result.ok) {
    return { title: "Lecture" };
  }
  return { title: result.data?.lecture.title ?? "Lecture not found" };
}

export default async function LecturePage({ params }: LecturePageProps) {
  const tumStreamId = parseStreamIdParam((await params).tumStreamId);
  if (tumStreamId === null) {
    notFound();
  }
  const result = await getLectureDashboard(tumStreamId);
  if (!result.ok) {
    return (
      <ErrorState title="Couldn't load this lecture" message={result.message} />
    );
  }
  if (result.data === null) {
    notFound();
  }
  const { lecture, questions, analytics } = result.data;
  const topics = groupByTopic(
    analytics.needs_attention.map((item) => ({ lecture, item })),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <LectureHeader lecture={lecture} />
        <KpiStrip analytics={analytics} topicsToRevisit={topics.length} />
      </div>
      <StruggleChartCard lecture={lecture} questions={questions} />
      <NeedsAttention groups={topics} questions={questions} />
      <QuestionBrowser lecture={lecture} questions={questions} />
    </div>
  );
}
