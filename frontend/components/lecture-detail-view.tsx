"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Loader2,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Sparkles,
  Trash2,
} from "lucide-react";

import { QuestionModal } from "@/components/question-modal";
import { Button } from "@/components/ui/button";

import {
  api,
  formatTimestamp,
  getTumLiveJumpUrl,
  OPTION_LETTERS,
} from "@/lib/api";
import type {
  CreateQuestionRequest,
  LectureAnalyticsOut,
  LectureQuizDataOut,
  QuestionAdminOut,
  UpdateQuestionRequest,
} from "@/lib/api-client";

interface LectureDetailViewProps {
  initialAnalytics: LectureAnalyticsOut;
  initialQuizData: LectureQuizDataOut | null;
  isDemoPreview?: boolean;
}

type FilterKey = "all" | "attention" | "verified" | "mandatory" | "hidden";

export function LectureDetailView({
  initialAnalytics,
  initialQuizData,
  isDemoPreview = false,
}: LectureDetailViewProps) {
  const [analytics, setAnalytics] =
    useState<LectureAnalyticsOut>(initialAnalytics);
  const [quizMeta, setQuizMeta] = useState<LectureQuizDataOut | null>(
    initialQuizData,
  );
  const [filter, setFilter] = useState<FilterKey>("all");
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reprocessing, setReprocessing] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalState, setModalState] = useState<
    | { open: false }
    | { open: true; mode: "create" | "edit"; q?: QuestionAdminOut }
  >({ open: false });

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const streamId = analytics.tum_stream_id;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [anRes, qdRes] = await Promise.all([
        api.analytics.getLectureAnalytics({ tum_stream_id: streamId }),
        api.lectures.getLectureQuizData({ tum_stream_id: streamId }),
      ]);
      if (anRes.data) setAnalytics(anRes.data);
      if (qdRes.data) setQuizMeta(qdRes.data);
    } finally {
      setRefreshing(false);
    }
  }, [streamId]);

  const isProcessing =
    quizMeta?.status === "pending" ||
    quizMeta?.status === "processing_first_chunk" ||
    quizMeta?.status === "first_chunk_ready";

  useEffect(() => {
    if (!isProcessing) return;
    const id = window.setInterval(() => {
      void refreshData();
    }, 5000);
    return () => window.clearInterval(id);
  }, [isProcessing, refreshData]);

  const filteredQuestions = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    return analytics.questions.filter((q) => {
      if (filter === "attention" && !q.stats.needs_attention) return false;
      if (filter === "verified" && !q.is_verified_by_lecturer) return false;
      if (filter === "mandatory" && !q.is_pinned_mandatory) return false;
      if (filter === "hidden" && q.is_active) return false;
      if (qLower) {
        const hay =
          `${q.topic_tag} ${q.question_text} ${q.explanation}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [analytics.questions, filter, search]);

  async function handleQuickUpdate(
    q: QuestionAdminOut,
    patch: UpdateQuestionRequest,
    label: string,
  ) {
    if (isDemoPreview) {
      setAnalytics((prev) => ({
        ...prev,
        questions: prev.questions.map((item) =>
          item.id === q.id
            ? {
                ...item,
                topic_tag: patch.topic_tag ?? item.topic_tag,
                question_text: patch.question_text ?? item.question_text,
                options: patch.options ? [...patch.options] : item.options,
                correct_option_index:
                  patch.correct_option_index ?? item.correct_option_index,
                explanation: patch.explanation ?? item.explanation,
                is_verified_by_lecturer:
                  patch.is_verified_by_lecturer ?? item.is_verified_by_lecturer,
                is_pinned_mandatory:
                  patch.is_pinned_mandatory ?? item.is_pinned_mandatory,
                is_active: patch.is_active ?? item.is_active,
              }
            : item,
        ),
      }));
      showToast(`${label} (demo preview)`);
      return;
    }
    setBusyId(q.id);
    setActionError(null);
    try {
      const res = await api.questions.updateQuestion({
        question_id: q.id,
        updateQuestionRequest: patch,
      });
      if (res.error) {
        setActionError("Failed to update question. Please try again.");
        return;
      }
      await refreshData();
      showToast(label);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(q: QuestionAdminOut) {
    if (confirmDeleteId !== q.id) {
      setConfirmDeleteId(q.id);
      return;
    }
    if (isDemoPreview) {
      setConfirmDeleteId(null);
      setAnalytics((prev) => ({
        ...prev,
        questions: prev.questions.filter((item) => item.id !== q.id),
      }));
      showToast("Question deleted (demo preview).");
      return;
    }
    setBusyId(q.id);
    setActionError(null);
    try {
      const res = await api.questions.deleteQuestion({ question_id: q.id });
      if (res.error) {
        setActionError("Failed to delete question.");
        return;
      }
      setConfirmDeleteId(null);
      await refreshData();
      showToast("Question deleted.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReprocess() {
    setReprocessing(true);
    setActionError(null);
    try {
      const res = await api.lectures.ingestLecture({
        lectureIngestRequest: {
          lecture_url: analytics.lecture_url,
          force_reprocess: true,
        },
      });
      if (res.error) {
        setActionError("Could not start re-processing for this lecture.");
        return;
      }
      await refreshData();
      showToast("Re-generating AI questions in background…");
    } finally {
      setReprocessing(false);
    }
  }

  async function handleCreateQuestion(payload: CreateQuestionRequest) {
    if (isDemoPreview) {
      const now = new Date().toISOString();
      const newQ: QuestionAdminOut = {
        id: `demo-custom-${Date.now()}`,
        lecture_id: analytics.lecture_id,
        covered_start_sec: payload.covered_start_sec,
        covered_end_sec: payload.covered_end_sec,
        answer_timestamp_sec: payload.answer_timestamp_sec,
        topic_tag: payload.topic_tag,
        question_text: payload.question_text,
        options: [...payload.options],
        correct_option_index: payload.correct_option_index,
        explanation: payload.explanation,
        importance_score: payload.importance_score ?? 0.9,
        source: "lecturer",
        is_verified_by_lecturer: true,
        is_pinned_mandatory: payload.is_pinned_mandatory ?? false,
        is_active: payload.is_active ?? true,
        stats: {
          total_attempts: 0,
          answered_attempts: 0,
          correct_attempts: 0,
          skipped_attempts: 0,
          rewatched_before_answer_count: 0,
          accuracy_pct: null,
          rewatch_rate_pct: null,
          skip_rate_pct: null,
          option_counts: [0, 0, 0, 0],
          option_percentages: [0, 0, 0, 0],
          needs_attention: false,
        },
        created_at: now,
        updated_at: now,
      };
      setAnalytics((prev) => ({
        ...prev,
        questions: [...prev.questions, newQ].sort(
          (a, b) => a.answer_timestamp_sec - b.answer_timestamp_sec,
        ),
      }));
      showToast("Custom question added (demo preview).");
      return;
    }
    const res = await api.questions.createLectureQuestion({
      tum_stream_id: streamId,
      createQuestionRequest: payload,
    });
    if (res.error) throw new Error("Failed to create question.");
    await refreshData();
    showToast("Custom question added.");
  }

  async function handleSaveEdit(
    questionId: string,
    payload: UpdateQuestionRequest,
  ) {
    if (isDemoPreview) {
      setAnalytics((prev) => ({
        ...prev,
        questions: prev.questions.map((item) =>
          item.id === questionId
            ? {
                ...item,
                topic_tag: payload.topic_tag ?? item.topic_tag,
                question_text: payload.question_text ?? item.question_text,
                options: payload.options ? [...payload.options] : item.options,
                correct_option_index:
                  payload.correct_option_index ?? item.correct_option_index,
                explanation: payload.explanation ?? item.explanation,
                answer_timestamp_sec:
                  payload.answer_timestamp_sec ?? item.answer_timestamp_sec,
                covered_start_sec:
                  payload.covered_start_sec ?? item.covered_start_sec,
                covered_end_sec:
                  payload.covered_end_sec ?? item.covered_end_sec,
                is_verified_by_lecturer: true,
                is_pinned_mandatory:
                  payload.is_pinned_mandatory ?? item.is_pinned_mandatory,
                is_active: payload.is_active ?? item.is_active,
              }
            : item,
        ),
      }));
      showToast("Question updated & marked verified (demo preview).");
      return;
    }
    const res = await api.questions.updateQuestion({
      question_id: questionId,
      updateQuestionRequest: payload,
    });
    if (res.error) throw new Error("Failed to update question.");
    await refreshData();
    showToast("Question updated & marked verified.");
  }

  async function handlePdfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPdf(true);
    try {
      const res = await api.lectures.uploadLectureSlidesPdf({
        tum_stream_id: streamId,
        uploadLectureSlidesPdf: { file },
      });
      if (res.data) {
        showToast(
          `Uploaded slides (${res.data.pages_extracted} pages extracted).`,
        );
      }
    } finally {
      setUploadingPdf(false);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-8">
      {toast && (
        <div className="fixed right-6 bottom-6 z-50 rounded-xl border bg-card px-4 py-2.5 text-sm font-medium shadow-lg">
          {toast}
        </div>
      )}

      {isDemoPreview && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-800 dark:text-blue-300">
          <span className="font-semibold">Offline Demo Preview:</span> Curation
          actions (Verify, Pin, Hide, Edit, Add, Delete) work interactively in
          your browser session. Connect FastAPI on{" "}
          <code className="rounded bg-blue-500/15 px-1 py-0.5">
            localhost:8000
          </code>{" "}
          to persist changes to PostgreSQL.
        </div>
      )}

      {/* Header */}
      <section className="space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Back to All Courses
        </Link>

        <div className="flex flex-col gap-4 rounded-2xl border bg-card p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {analytics.course_name}
              </span>
              <span>·</span>
              <span>Stream #{streamId}</span>
              {quizMeta && (
                <>
                  <span>·</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono uppercase">
                    {quizMeta.detected_language}
                  </span>
                  <span>·</span>
                  <span>{quizMeta.break_slots.length} natural pause slots</span>
                </>
              )}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {analytics.title}
            </h1>
            {isProcessing && (
              <p className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400">
                <Loader2 className="size-3.5 animate-spin" />
                Pipeline active ({quizMeta?.status}) — processed up to{" "}
                {formatTimestamp(quizMeta?.processed_until_sec ?? 0)}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshData()}
              disabled={refreshing}
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => void handlePdfUpload(e)}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={uploadingPdf}
              onClick={() => pdfInputRef.current?.click()}
            >
              {uploadingPdf ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FileUp className="size-4" />
              )}
              Upload Slides PDF
            </Button>
            <a
              href={analytics.lecture_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted"
            >
              TUM Live
              <ExternalLink className="size-3.5" />
            </a>
            <Button
              variant="outline"
              size="sm"
              disabled={reprocessing || isProcessing}
              onClick={() => void handleReprocess()}
            >
              {reprocessing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}
              Re-generate AI
            </Button>
            <Button
              size="sm"
              onClick={() => setModalState({ open: true, mode: "create" })}
            >
              <Plus className="size-4" />
              Add Custom Question
            </Button>
          </div>
        </div>
      </section>

      {actionError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {actionError}
        </div>
      )}

      {/* Analytics KPIs */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4">
          <div className="text-xs text-muted-foreground">Overall Accuracy</div>
          <p className="mt-2 text-2xl font-semibold">
            {analytics.overall_accuracy_pct != null
              ? `${analytics.overall_accuracy_pct}%`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {analytics.answered_attempts} answered attempts
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="text-xs text-muted-foreground">
            Total Anonymous Attempts
          </div>
          <p className="mt-2 text-2xl font-semibold">
            {analytics.total_attempts}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Across {analytics.questions.length} questions
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Rewatched Before Answering</span>
            <RotateCcw className="size-3.5 text-blue-500" />
          </div>
          <p className="mt-2 text-2xl font-semibold">
            {analytics.rewatch_before_answer_pct != null
              ? `${analytics.rewatch_before_answer_pct}%`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Indicates confusion before answering
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Skip Rate</span>
            <SkipForward className="size-3.5 text-muted-foreground" />
          </div>
          <p className="mt-2 text-2xl font-semibold">
            {analytics.skip_rate_pct != null
              ? `${analytics.skip_rate_pct}%`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {analytics.skipped_attempts} skipped responses
          </p>
        </div>
      </section>

      {/* Topics Needing Attention Banner */}
      {analytics.topics_needing_attention.length > 0 && (
        <section className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="flex-1 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  Topics Needing Attention in Next Lecture / Exercise Sheet
                </h2>
                <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
                  Students struggled most or frequently jumped back to rewatch
                  these concepts:
                </p>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {analytics.topics_needing_attention.map((t) => (
                  <div
                    key={t.topic_tag}
                    className="rounded-xl border border-amber-500/25 bg-background/80 p-3"
                  >
                    <div className="text-sm font-semibold">{t.topic_tag}</div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-medium text-rose-600 dark:text-rose-400">
                        {t.accuracy_pct}% correct
                      </span>
                      <span>·</span>
                      <span>{t.rewatch_rate_pct}% rewatched</span>
                      <span>·</span>
                      <span>{t.total_attempts} tries</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Question Pool Curation */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All (${analytics.questions.length})`],
                [
                  "attention",
                  `Needs Attention (${analytics.questions.filter((q) => q.stats.needs_attention).length})`,
                ],
                [
                  "verified",
                  `Verified (${analytics.questions.filter((q) => q.is_verified_by_lecturer).length})`,
                ],
                [
                  "mandatory",
                  `Mandatory (${analytics.questions.filter((q) => q.is_pinned_mandatory).length})`,
                ],
                [
                  "hidden",
                  `Hidden (${analytics.questions.filter((q) => !q.is_active).length})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  filter === key
                    ? "bg-primary text-primary-foreground"
                    : "border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search topic or question..."
              className="w-full rounded-lg border bg-card py-1.5 pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
        </div>

        <div className="space-y-4">
          {filteredQuestions.map((q) => {
            const isBusy = busyId === q.id;
            return (
              <article
                key={q.id}
                className={`rounded-2xl border bg-card p-5 transition-opacity ${
                  !q.is_active ? "opacity-60" : ""
                } ${q.stats.needs_attention ? "border-amber-500/40" : ""}`}
              >
                {/* Top Metadata Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={getTumLiveJumpUrl(
                        analytics.lecture_url,
                        q.answer_timestamp_sec,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-2 py-0.5 font-mono text-xs font-medium text-blue-700 hover:bg-blue-500/20 dark:text-blue-400"
                    >
                      {formatTimestamp(q.answer_timestamp_sec)}
                      <ExternalLink className="size-3" />
                    </a>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">
                      {q.topic_tag}
                    </span>
                    {q.is_verified_by_lecturer ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-3" />
                        Verified by Lecturer
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/12 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-400">
                        <Sparkles className="size-3" />
                        AI-generated
                      </span>
                    )}
                    {q.is_pinned_mandatory && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-400">
                        <Pin className="size-3" />
                        Mandatory
                      </span>
                    )}
                    {q.stats.needs_attention && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="size-3" />
                        Low accuracy ({q.stats.accuracy_pct}%)
                      </span>
                    )}
                    {!q.is_active && (
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        Hidden from students
                      </span>
                    )}
                  </div>

                  {/* Quick Curation Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant={
                        q.is_verified_by_lecturer ? "secondary" : "outline"
                      }
                      size="xs"
                      disabled={isBusy}
                      onClick={() =>
                        void handleQuickUpdate(
                          q,
                          {
                            is_verified_by_lecturer: !q.is_verified_by_lecturer,
                          },
                          q.is_verified_by_lecturer
                            ? "Verification removed."
                            : "Marked as Verified by Lecturer.",
                        )
                      }
                    >
                      <CheckCircle2 className="size-3.5" />
                      {q.is_verified_by_lecturer ? "Verified" : "Verify"}
                    </Button>
                    <Button
                      variant={q.is_pinned_mandatory ? "secondary" : "outline"}
                      size="xs"
                      disabled={isBusy}
                      onClick={() =>
                        void handleQuickUpdate(
                          q,
                          { is_pinned_mandatory: !q.is_pinned_mandatory },
                          q.is_pinned_mandatory
                            ? "Unpinned mandatory flag."
                            : "Pinned as Mandatory question.",
                        )
                      }
                    >
                      <Pin className="size-3.5" />
                      {q.is_pinned_mandatory ? "Pinned" : "Pin"}
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={isBusy}
                      onClick={() =>
                        void handleQuickUpdate(
                          q,
                          { is_active: !q.is_active },
                          q.is_active
                            ? "Hidden from students."
                            : "Activated for students.",
                        )
                      }
                    >
                      {q.is_active ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                      {q.is_active ? "Hide" : "Show"}
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={isBusy}
                      onClick={() =>
                        setModalState({ open: true, mode: "edit", q })
                      }
                    >
                      <Pencil className="size-3.5" />
                      Edit
                    </Button>
                    {confirmDeleteId === q.id ? (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="destructive"
                          size="xs"
                          disabled={isBusy}
                          onClick={() => void handleDelete(q)}
                        >
                          Confirm delete
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={isBusy}
                        aria-label="Delete question"
                        onClick={() => void handleDelete(q)}
                      >
                        <Trash2 className="size-3.5 text-rose-500" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Question Text & Explanation */}
                <div className="mt-3 space-y-1.5">
                  <h3 className="text-base leading-snug font-medium">
                    {q.question_text}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Explanation:
                    </span>{" "}
                    {q.explanation}
                  </p>
                </div>

                {/* Option Distribution Bars (A / B / C / D) */}
                <div className="mt-4 grid gap-2">
                  {q.options.map((opt, idx) => {
                    const isCorrect = idx === q.correct_option_index;
                    const count = q.stats.option_counts?.[idx] ?? 0;
                    const pct = q.stats.option_percentages?.[idx] ?? 0;
                    return (
                      <div
                        key={idx}
                        className={`relative overflow-hidden rounded-lg border px-3 py-2 text-xs ${
                          isCorrect
                            ? "border-emerald-500/40 bg-emerald-500/5"
                            : "bg-muted/20"
                        }`}
                      >
                        <div
                          className={`pointer-events-none absolute inset-y-0 left-0 transition-all ${
                            isCorrect
                              ? "bg-emerald-500/15"
                              : pct >= 25
                                ? "bg-rose-500/15"
                                : "bg-muted/60"
                          }`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                        <div className="relative flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex size-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold ${
                                isCorrect
                                  ? "bg-emerald-600 text-white"
                                  : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {OPTION_LETTERS[idx]}
                            </span>
                            <span className={isCorrect ? "font-medium" : ""}>
                              {opt}
                            </span>
                          </div>
                          <div className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {pct}% ({count})
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Footer stats */}
                <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
                  <span>
                    Covers {formatTimestamp(q.covered_start_sec)} –{" "}
                    {formatTimestamp(q.covered_end_sec)}
                  </span>
                  <span>Importance: {q.importance_score.toFixed(1)}/10</span>
                  <span>
                    Accuracy:{" "}
                    <strong className="text-foreground">
                      {q.stats.accuracy_pct != null
                        ? `${q.stats.accuracy_pct}%`
                        : "No answers yet"}
                    </strong>{" "}
                    ({q.stats.total_attempts} attempts)
                  </span>
                  {q.stats.rewatch_rate_pct != null && (
                    <span>
                      Rewatched before answer: {q.stats.rewatch_rate_pct}%
                    </span>
                  )}
                </div>
              </article>
            );
          })}

          {filteredQuestions.length === 0 && (
            <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
              No questions match this filter.
            </div>
          )}
        </div>
      </section>

      {modalState.open && (
        <QuestionModal
          mode={modalState.mode}
          initial={modalState.q}
          defaultStartSec={quizMeta?.speech_start_sec ?? 600}
          onClose={() => setModalState({ open: false })}
          onCreate={handleCreateQuestion}
          onUpdate={handleSaveEdit}
        />
      )}
    </div>
  );
}
