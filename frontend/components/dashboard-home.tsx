"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileUp,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";

import { api, formatTimestamp } from "@/lib/api";
import type { LectureSummaryOut } from "@/lib/api-client";

interface DashboardHomeProps {
  initialLectures: LectureSummaryOut[];
  isDemoPreview?: boolean;
}

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "completed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="size-3" />
          Completed
        </span>
      );
    case "first_chunk_ready":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-400">
          <Loader2 className="size-3 animate-spin" />
          First Quiz Ready
        </span>
      );
    case "processing_first_chunk":
    case "pending":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
          <Loader2 className="size-3 animate-spin" />
          Processing Chunk 1
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-400">
          Failed
        </span>
      );
  }
}

export function DashboardHome({
  initialLectures,
  isDemoPreview = false,
}: DashboardHomeProps) {
  const [lectures, setLectures] =
    useState<LectureSummaryOut[]>(initialLectures);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [lectureUrl, setLectureUrl] = useState("");
  const [slidesFile, setSlidesFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const refreshLectures = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const { data, error } = await api.lectures.listLectures();
      if (error) {
        setRefreshError("Could not reach the backend API. Is FastAPI running?");
      } else if (data) {
        setLectures(data);
      }
    } catch {
      setRefreshError("Could not reach the backend API. Is FastAPI running?");
    } finally {
      setRefreshing(false);
    }
  }, []);

  const hasProcessing = useMemo(
    () =>
      lectures.some(
        (l) =>
          l.status === "pending" ||
          l.status === "processing_first_chunk" ||
          l.status === "first_chunk_ready",
      ),
    [lectures],
  );

  useEffect(() => {
    if (!hasProcessing) return;
    const id = window.setInterval(() => {
      void refreshLectures();
    }, 5000);
    return () => window.clearInterval(id);
  }, [hasProcessing, refreshLectures]);

  const groupedByCourse = useMemo(() => {
    const map = new Map<
      string,
      { courseName: string; courseSlug: string; items: LectureSummaryOut[] }
    >();
    for (const lec of lectures) {
      const key = `${lec.course_slug}::${lec.course_name}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(lec);
      } else {
        map.set(key, {
          courseName: lec.course_name,
          courseSlug: lec.course_slug,
          items: [lec],
        });
      }
    }
    return Array.from(map.values());
  }, [lectures]);

  const totals = useMemo(() => {
    const totalQuestions = lectures.reduce(
      (sum, l) => sum + (l.active_question_count ?? 0),
      0,
    );
    const totalVerified = lectures.reduce(
      (sum, l) => sum + (l.verified_question_count ?? 0),
      0,
    );
    const totalAttempts = lectures.reduce(
      (sum, l) => sum + (l.total_attempts ?? 0),
      0,
    );
    return {
      lectureCount: lectures.length,
      totalQuestions,
      totalVerified,
      totalAttempts,
    };
  }, [lectures]);

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    setImportError(null);
    if (!lectureUrl.trim()) {
      setImportError("Please paste a valid TUM Live recording URL.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.lectures.ingestLecture({
        lectureIngestRequest: {
          lecture_url: lectureUrl.trim(),
        },
      });
      if (res.error || !res.data) {
        const detail =
          typeof res.error === "object" &&
          res.error !== null &&
          "detail" in res.error
            ? String((res.error as { detail: unknown }).detail)
            : "Could not ingest this TUM Live URL.";
        setImportError(detail);
        return;
      }

      if (slidesFile) {
        await api.lectures.uploadLectureSlidesPdf({
          tum_stream_id: res.data.tum_stream_id,
          uploadLectureSlidesPdf: { file: slidesFile },
        });
      }

      setLectureUrl("");
      setSlidesFile(null);
      setImportOpen(false);
      await refreshLectures();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : "Unexpected import error.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      <section className="flex flex-col gap-4 rounded-2xl border bg-card p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">
            Course &amp; Lecture Overview
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Review AI-generated Active-Recall questions, verify or pin mandatory
            checks, and inspect anonymous student comprehension metrics across
            TUM Live recordings.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshLectures()}
            disabled={refreshing}
          >
            <RefreshCw
              className={`size-4 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setImportOpen(true)}>
            <Plus className="size-4" />
            Import TUM Live Lecture
          </Button>
        </div>
      </section>

      {/* KPI Row */}
      {isDemoPreview && !refreshError && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-800 dark:text-blue-300">
          <span className="font-semibold">Offline Demo Preview:</span> Showing
          built-in TUM sample lectures so you can explore the Lecturer Portal
          without starting the backend. Start FastAPI on{" "}
          <code className="rounded bg-blue-500/15 px-1 py-0.5">
            localhost:8000
          </code>{" "}
          for live ingestion and database persistence.
        </div>
      )}
      {refreshError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {refreshError}
        </div>
      )}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Lectures Indexed</span>
            <BookOpen className="size-4 text-blue-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{totals.lectureCount}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Active Questions</span>
            <Sparkles className="size-4 text-violet-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{totals.totalQuestions}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Lecturer Verified</span>
            <CheckCircle2 className="size-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{totals.totalVerified}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Anonymous Answers</span>
            <BarChart3 className="size-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold">{totals.totalAttempts}</p>
        </div>
      </section>

      {/* Course Groups */}
      {groupedByCourse.length === 0 ? (
        <section className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-card/50 px-6 py-16 text-center">
          <Sparkles className="mb-3 size-8 text-muted-foreground" />
          <h2 className="text-lg font-medium">No lectures processed yet</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Import a public TUM Live recording URL now or open any recording
            with the browser extension installed to generate questions
            automatically.
          </p>
          <Button className="mt-5" onClick={() => setImportOpen(true)}>
            <Plus className="size-4" />
            Import Your First Lecture
          </Button>
        </section>
      ) : (
        <div className="space-y-8">
          {groupedByCourse.map((group) => (
            <section key={group.courseSlug} className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">
                    {group.courseName}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Course slug: <code>{group.courseSlug}</code> ·{" "}
                    {group.items.length}{" "}
                    {group.items.length === 1 ? "recording" : "recordings"}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {group.items.map((lec) => (
                  <div
                    key={lec.id}
                    className="group flex flex-col justify-between rounded-xl border bg-card p-5 transition-colors hover:border-blue-500/40"
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge status={lec.status} />
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono uppercase">
                            {lec.detected_language}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3" />
                            {formatTimestamp(lec.duration_sec)}
                          </span>
                          {lec.has_uploaded_slides && (
                            <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-blue-600 dark:text-blue-400">
                              PDF Slides
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <h3 className="text-base leading-snug font-semibold">
                          {lec.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Stream ID #{lec.tum_stream_id}
                        </p>
                      </div>

                      {lec.error_message && (
                        <p className="rounded-md bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                          {lec.error_message}
                        </p>
                      )}

                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-3 text-center">
                        <div>
                          <div className="text-xs text-muted-foreground">
                            Questions
                          </div>
                          <div className="text-sm font-semibold">
                            {lec.active_question_count ?? 0}
                            <span className="text-xs font-normal text-muted-foreground">
                              {" "}
                              ({lec.verified_question_count ?? 0} ✓)
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">
                            Attempts
                          </div>
                          <div className="text-sm font-semibold">
                            {lec.total_attempts ?? 0}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">
                            Accuracy
                          </div>
                          <div
                            className={`text-sm font-semibold ${
                              lec.accuracy_pct != null && lec.accuracy_pct < 50
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {lec.accuracy_pct != null
                              ? `${lec.accuracy_pct}%`
                              : "—"}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t pt-3">
                      <a
                        href={lec.lecture_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        Open on TUM Live
                        <ExternalLink className="size-3" />
                      </a>
                      <Link
                        href={`/lectures/${lec.tum_stream_id}`}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Manage &amp; Analytics
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Import Lecture Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border bg-card p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold">
                  Import TUM Live Lecture
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Pre-process a TUM Live recording before students watch. Chunk
                  1 (~25 min) is prioritized first.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleImport} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="lecture-url">
                  TUM Live Recording URL
                </label>
                <input
                  id="lecture-url"
                  type="url"
                  required
                  value={lectureUrl}
                  onChange={(e) => setLectureUrl(e.target.value)}
                  placeholder="https://live.rbg.tum.de/w/950942542/76593"
                  className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="slides-pdf">
                  Optional Moodle Slide Deck (.pdf)
                </label>
                <label
                  htmlFor="slides-pdf"
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-dashed bg-muted/30 px-3 py-3 text-xs text-muted-foreground hover:bg-muted/60"
                >
                  <FileUp className="size-4 shrink-0 text-blue-500" />
                  <span className="truncate">
                    {slidesFile
                      ? slidesFile.name
                      : "Click to attach PDF slides (otherwise slides are extracted automatically from TUM Live PRESENTATION video)"}
                  </span>
                </label>
                <input
                  id="slides-pdf"
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setSlidesFile(e.target.files?.[0] ?? null)}
                />
              </div>

              {importError && (
                <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                  {importError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setImportOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Starting Pipeline...
                    </>
                  ) : (
                    "Start Ingestion"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
