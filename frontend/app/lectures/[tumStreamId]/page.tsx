import { notFound } from "next/navigation";

import { LectureDetailView } from "@/components/lecture-detail-view";

import { api } from "@/lib/api";
import { getDemoLectureBundle } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export default async function LectureDetailPage({
  params,
}: {
  params: Promise<{ tumStreamId: string }>;
}) {
  const { tumStreamId } = await params;
  const streamId = Number(tumStreamId);
  if (!Number.isInteger(streamId) || streamId <= 0) {
    notFound();
  }

  let liveAnalytics = null;
  let liveQuizData = null;

  try {
    const [analyticsRes, quizDataRes] = await Promise.all([
      api.analytics.getLectureAnalytics({ tum_stream_id: streamId }),
      api.lectures.getLectureQuizData({ tum_stream_id: streamId }),
    ]);

    if (analyticsRes.data) {
      liveAnalytics = analyticsRes.data;
      liveQuizData = quizDataRes.data ?? null;
    }
  } catch {
    // Fall through to offline demo bundle when backend is not running
  }

  if (liveAnalytics) {
    return (
      <LectureDetailView
        initialAnalytics={liveAnalytics}
        initialQuizData={liveQuizData}
        isDemoPreview={false}
      />
    );
  }

  const demoBundle = getDemoLectureBundle(streamId);
  if (!demoBundle) {
    notFound();
  }

  return (
    <LectureDetailView
      initialAnalytics={demoBundle.analytics}
      initialQuizData={demoBundle.quizData}
      isDemoPreview={true}
    />
  );
}
