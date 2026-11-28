import { DashboardHome } from "@/components/dashboard-home";

import { api } from "@/lib/api";
import type { LectureSummaryOut } from "@/lib/api-client";
import { DEMO_LECTURES } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export default async function Page() {
  let initialLectures: LectureSummaryOut[] = [];
  let isDemoPreview = false;
  try {
    const { data, error } = await api.lectures.listLectures();
    if (data && !error) {
      initialLectures = data;
    } else {
      initialLectures = DEMO_LECTURES;
      isDemoPreview = true;
    }
  } catch {
    initialLectures = DEMO_LECTURES;
    isDemoPreview = true;
  }

  return (
    <DashboardHome
      initialLectures={initialLectures}
      isDemoPreview={isDemoPreview}
    />
  );
}
