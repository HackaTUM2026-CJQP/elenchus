"use client";

import { useState } from "react";

import { Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { OPTION_LETTERS } from "@/lib/api";
import type {
  CreateQuestionRequest,
  QuestionAdminOut,
  UpdateQuestionRequest,
} from "@/lib/api-client";

interface QuestionModalProps {
  mode: "create" | "edit";
  initial?: QuestionAdminOut;
  defaultStartSec?: number;
  onClose: () => void;
  onCreate?: (payload: CreateQuestionRequest) => Promise<void>;
  onUpdate?: (
    questionId: string,
    payload: UpdateQuestionRequest,
  ) => Promise<void>;
}

export function QuestionModal({
  mode,
  initial,
  defaultStartSec = 600,
  onClose,
  onCreate,
  onUpdate,
}: QuestionModalProps) {
  const [topicTag, setTopicTag] = useState(initial?.topic_tag ?? "");
  const [questionText, setQuestionText] = useState(
    initial?.question_text ?? "",
  );
  const [options, setOptions] = useState<[string, string, string, string]>([
    initial?.options[0] ?? "",
    initial?.options[1] ?? "",
    initial?.options[2] ?? "",
    initial?.options[3] ?? "",
  ]);
  const [correctIndex, setCorrectIndex] = useState(
    initial?.correct_option_index ?? 0,
  );
  const [explanation, setExplanation] = useState(initial?.explanation ?? "");
  const [answerTs, setAnswerTs] = useState(
    String(Math.round(initial?.answer_timestamp_sec ?? defaultStartSec)),
  );
  const [coveredStart, setCoveredStart] = useState(
    String(
      Math.round(
        initial?.covered_start_sec ?? Math.max(0, defaultStartSec - 120),
      ),
    ),
  );
  const [coveredEnd, setCoveredEnd] = useState(
    String(Math.round(initial?.covered_end_sec ?? defaultStartSec + 180)),
  );
  const [importance, setImportance] = useState(
    String(initial?.importance_score ?? 8.5),
  );
  const [isPinned, setIsPinned] = useState(
    initial?.is_pinned_mandatory ?? false,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (options.some((o) => !o.trim())) {
      setError("All 4 answer options must be filled in.");
      return;
    }
    setSaving(true);
    try {
      const trimmedOptions: [string, string, string, string] = [
        options[0].trim(),
        options[1].trim(),
        options[2].trim(),
        options[3].trim(),
      ];
      const base = {
        topic_tag: topicTag.trim() || "Lecture Concept",
        question_text: questionText.trim(),
        options: trimmedOptions,
        correct_option_index: correctIndex,
        explanation: explanation.trim(),
        answer_timestamp_sec: Math.max(0, Number(answerTs) || 0),
        covered_start_sec: Math.max(0, Number(coveredStart) || 0),
        covered_end_sec: Math.max(
          Number(coveredStart) || 0,
          Number(coveredEnd) || 0,
        ),
        importance_score: Math.min(10, Math.max(1, Number(importance) || 8)),
        is_pinned_mandatory: isPinned,
      };

      if (mode === "create" && onCreate) {
        await onCreate({ ...base, is_active: true });
      } else if (mode === "edit" && initial && onUpdate) {
        await onUpdate(initial.id, {
          ...base,
          is_verified_by_lecturer: true,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save question.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border bg-card p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">
              {mode === "create" ? "Add Custom Question" : "Edit Quiz Question"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {mode === "create"
                ? "Lecturer-created questions are automatically verified."
                : "Saving edits marks the question as verified and refreshes rephrase caches."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Topic Tag</label>
              <input
                type="text"
                required
                value={topicTag}
                onChange={(e) => setTopicTag(e.target.value)}
                placeholder="e.g. Backpropagation"
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">
                Importance Score (1–10)
              </label>
              <input
                type="number"
                min={1}
                max={10}
                step={0.5}
                value={importance}
                onChange={(e) => setImportance(e.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium">Question Prompt</label>
            <textarea
              required
              rows={2}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder="Write a conceptual active-recall question..."
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium">
              Answer Choices (select the correct option)
            </label>
            {OPTION_LETTERS.map((letter, idx) => (
              <div key={letter} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correctOption"
                  checked={correctIndex === idx}
                  onChange={() => setCorrectIndex(idx)}
                  className="size-4 accent-emerald-600"
                />
                <span className="w-5 text-xs font-semibold text-muted-foreground">
                  {letter}
                </span>
                <input
                  type="text"
                  required
                  value={options[idx]}
                  onChange={(e) => {
                    const next: [string, string, string, string] = [...options];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  placeholder={`Option ${letter}`}
                  className={`w-full rounded-lg border bg-background px-3 py-1.5 text-sm ${
                    correctIndex === idx
                      ? "border-emerald-500/60 ring-1 ring-emerald-500/30"
                      : ""
                  }`}
                />
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium">
              Feedback Explanation (shown immediately after answering)
            </label>
            <textarea
              required
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="Explain why the correct answer is right..."
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">
                Answer Timestamp (sec)
              </label>
              <input
                type="number"
                min={0}
                value={answerTs}
                onChange={(e) => setAnswerTs(e.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-1.5 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Covered From (sec)</label>
              <input
                type="number"
                min={0}
                value={coveredStart}
                onChange={(e) => setCoveredStart(e.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-1.5 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Covered Until (sec)</label>
              <input
                type="number"
                min={0}
                value={coveredEnd}
                onChange={(e) => setCoveredEnd(e.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isPinned}
              onChange={(e) => setIsPinned(e.target.checked)}
              className="size-4 accent-blue-600"
            />
            <span>
              Pin as Mandatory Question (always prioritized in quizzes)
            </span>
          </label>

          {error && (
            <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Saving...
                </>
              ) : mode === "create" ? (
                "Create Question"
              ) : (
                "Save Changes"
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
