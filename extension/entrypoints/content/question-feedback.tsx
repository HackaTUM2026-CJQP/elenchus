/**
 * Optional thumbs-up / thumbs-down feedback controls shown in the corner of
 * the quiz feedback banner. Thumbs down opens a compact inline panel where
 * the student can optionally pick a reason and leave a short note.
 */
import { useState, type FormEvent, type KeyboardEvent } from "react";

import { cn } from "cn";
import { ThumbsDown, ThumbsUp, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { FeedbackCreate } from "@/lib/api-client";
import type { FeedbackPayload } from "@/lib/messaging";
import type { QuestionFeedbackRecord } from "@/lib/session-store";

type FeedbackReason = NonNullable<FeedbackCreate["reason"]>;

const REASON_OPTIONS: readonly { value: FeedbackReason; label: string }[] = [
  { value: "unclear_wording", label: "Unclear wording" },
  { value: "wrong_or_ambiguous", label: "Wrong or ambiguous" },
  { value: "off_topic", label: "Off-topic" },
  { value: "too_easy", label: "Too easy" },
  { value: "other", label: "Other" },
];

export interface QuestionFeedbackCornerProps {
  questionId: string;
  feedback: QuestionFeedbackRecord | undefined;
  onSubmit: (questionId: string, feedback: FeedbackPayload) => void;
  onClear: (questionId: string) => void;
}

export function QuestionFeedbackCorner({
  questionId,
  feedback,
  onSubmit,
  onClear,
}: QuestionFeedbackCornerProps) {
  const vote = feedback?.vote ?? null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Helpful question"
        aria-pressed={vote === "up"}
        title="Good question"
        onClick={() => {
          if (vote === "up") {
            onClear(questionId);
          } else {
            onSubmit(questionId, { vote: "up", reason: null, comment: null });
          }
        }}
        className={cn(
          "text-muted-foreground hover:text-foreground",
          vote === "up" &&
            "bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/20 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200",
        )}
      >
        <ThumbsUp className="size-3.5" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Report issue with question"
        aria-pressed={vote === "down"}
        title="Needs improvement"
        onClick={() => {
          if (vote === "down") {
            onClear(questionId);
          } else {
            onSubmit(questionId, {
              vote: "down",
              reason: null,
              comment: null,
            });
          }
        }}
        className={cn(
          "text-muted-foreground hover:text-foreground",
          vote === "down" &&
            "bg-red-600/15 text-red-700 hover:bg-red-600/20 hover:text-red-800 dark:text-red-300 dark:hover:text-red-200",
        )}
      >
        <ThumbsDown className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}

export interface DownvoteReasonPanelProps {
  questionId: string;
  feedback: QuestionFeedbackRecord | undefined;
  open: boolean;
  onClose: () => void;
  onSubmit: (questionId: string, feedback: FeedbackPayload) => void;
}

export function DownvoteReasonPanel({
  questionId,
  feedback,
  open,
  onClose,
  onSubmit,
}: DownvoteReasonPanelProps) {
  const [draftComment, setDraftComment] = useState(feedback?.comment ?? "");
  const [savedNotice, setSavedNotice] = useState(false);

  if (feedback?.vote !== "down" || !open) {
    return null;
  }

  const currentReason = feedback.reason ?? null;
  const savedComment = feedback.comment ?? "";
  const trimmedDraft = draftComment.trim();
  const commentDirty = trimmedDraft !== savedComment;

  function toggleReason(reason: FeedbackReason) {
    const nextReason = currentReason === reason ? null : reason;
    setSavedNotice(true);
    onSubmit(questionId, {
      vote: "down",
      reason: nextReason,
      comment: trimmedDraft || null,
    });
  }

  function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavedNotice(true);
    onSubmit(questionId, {
      vote: "down",
      reason: currentReason,
      comment: trimmedDraft || null,
    });
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  return (
    <div
      onKeyDown={onPanelKeyDown}
      className="flex flex-col gap-2 rounded-md border border-border/70 bg-background/80 p-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          Optional: why didn&apos;t this question work?
        </span>
        <div className="flex items-center gap-1.5">
          {savedNotice && !commentDirty ? (
            <span className="text-[0.7rem] text-muted-foreground">Saved</span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close feedback details"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div
        role="group"
        aria-label="Reason for thumbs down"
        className="flex flex-wrap gap-1.5"
      >
        {REASON_OPTIONS.map((option) => {
          const active = currentReason === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => toggleReason(option.value)}
              className={cn(
                "rounded-full border px-2 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                active
                  ? "border-red-600/50 bg-red-600/12 font-medium text-red-800 dark:text-red-200"
                  : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <form onSubmit={submitComment} className="flex items-center gap-1.5">
        <input
          type="text"
          value={draftComment}
          maxLength={500}
          onChange={(event) => {
            setDraftComment(event.target.value);
            setSavedNotice(false);
          }}
          placeholder="Optional note for the lecturer, without your name…"
          aria-label="Optional note for the lecturer"
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        />
        <Button
          type="submit"
          size="xs"
          variant={commentDirty ? "default" : "outline"}
          disabled={!commentDirty && !trimmedDraft}
        >
          Save
        </Button>
      </form>
      <p className="text-[0.7rem] text-muted-foreground">
        Your vote, reason and note go to the lecturer anonymously. Don&apos;t
        include your name or other personal details.
      </p>
    </div>
  );
}
