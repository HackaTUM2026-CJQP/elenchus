import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { KpiStrip } from "@/components/analytics/kpi-strip";
import { LectureTimelineCard } from "@/components/analytics/lecture-timeline-card";
import { NeedsAttention } from "@/components/analytics/needs-attention";
import { ErrorState } from "@/components/error-state";
import { LectureHeader } from "@/components/lectures/lecture-header";
import { QuestionBrowser } from "@/components/questions/question-browser";

import { getLectureDashboard } from "@/lib/backend";
import { parseStreamIdParam } from "@/lib/route-params";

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

  return (
    <div className="flex flex-col gap-10 sm:gap-12">
      <div className="flex flex-col gap-6">
        <LectureHeader lecture={lecture} />
        <KpiStrip analytics={analytics} />
      </div>
      <LectureTimelineCard lecture={lecture} questions={questions} />
      <NeedsAttention items={analytics.needs_attention} questions={questions} />
      <QuestionBrowser lecture={lecture} questions={questions} />
    </div>
  );
}
