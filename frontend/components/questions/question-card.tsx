"use client";

import { startTransition, useOptimistic, useState } from "react";

import {
  BadgeCheckIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  PencilIcon,
  PinIcon,
  SparklesIcon,
  Trash2Icon,
  UserPenIcon,
} from "lucide-react";
import { toast } from "sonner";

import { OptionBars } from "@/components/questions/option-bars";
import { QuestionFormDialog } from "@/components/questions/question-form-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { accuracyTextClass } from "@/lib/accuracy";
import {
  deleteQuestion,
  updateQuestionFlags,
  type QuestionFlags,
} from "@/lib/actions/questions";
import type { QuestionWithStats } from "@/lib/api-client";
import { formatPercent, formatTimestamp, tumLiveUrl } from "@/lib/format";
import { cn } from "@/lib/utils";

type Flags = {
  is_verified_by_lecturer: boolean;
  is_pinned_mandatory: boolean;
  is_active: boolean;
};

export function QuestionCard({
  question,
  courseSlug,
}: {
  question: QuestionWithStats;
  courseSlug: string;
}) {
  const [flags, applyFlags] = useOptimistic<Flags, Partial<Flags>>(
    {
      is_verified_by_lecturer: question.is_verified_by_lecturer,
      is_pinned_mandatory: question.is_pinned_mandatory,
      is_active: question.is_active,
    },
    (current, patch) => ({ ...current, ...patch }),
  );
  const [deleting, setDeleting] = useOptimistic(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const { stats } = question;
  const answered = stats.attempts - stats.skipped;
  const link = (seconds: number) =>
    tumLiveUrl(courseSlug, question.tum_stream_id, seconds);

  function toggle(patch: QuestionFlags & Partial<Flags>) {
    startTransition(async () => {
      applyFlags(patch);
      const result = await updateQuestionFlags(question.id, patch);
      if (!result.ok) {
        toast.error("Couldn't update the question", {
          description: result.message,
        });
      }
    });
  }

  function remove() {
    startTransition(async () => {
      setDeleting(true);
      const result = await deleteQuestion(question.id);
      startTransition(() => setConfirmOpen(false));
      if (result.ok) {
        toast.success("Question deleted");
      } else {
        toast.error("Couldn't delete the question", {
          description: result.message,
        });
      }
    });
  }

  return (
    <article
      id={`question-${question.id}`}
      aria-labelledby={`question-${question.id}-text`}
      data-pending={deleting ? "" : undefined}
      className={cn(
        "flex scroll-mt-20 flex-col gap-4 rounded-xl bg-card p-4 text-card-foreground ring-1 ring-foreground/10 transition-opacity target:ring-2 target:ring-amber-500 data-pending:pointer-events-none data-pending:opacity-40",
        !flags.is_active && "bg-muted/40",
      )}
    >
      <header className="flex flex-wrap items-center gap-1.5">
        <a
          href={link(question.answer_timestamp_sec)}
          target="_blank"
          rel="noreferrer"
          className="rounded-md bg-primary px-1.5 py-0.5 font-mono text-xs font-medium text-primary-foreground tabular-nums hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label={`Open TUM Live at ${formatTimestamp(question.answer_timestamp_sec)} (opens in a new tab)`}
        >
          {formatTimestamp(question.answer_timestamp_sec)}
        </a>
        <Badge variant="outline" className="max-w-full truncate">
          {question.topic_tag}
        </Badge>
        {question.source === "ai" ? (
          <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-300">
            <SparklesIcon data-icon="inline-start" aria-hidden />
            AI-generated
          </Badge>
        ) : (
          <Badge variant="secondary">
            <UserPenIcon data-icon="inline-start" aria-hidden />
            Custom
          </Badge>
        )}
        {flags.is_verified_by_lecturer && (
          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <BadgeCheckIcon data-icon="inline-start" aria-hidden />
            Verified by Lecturer
          </Badge>
        )}
        {flags.is_pinned_mandatory && (
          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <PinIcon data-icon="inline-start" aria-hidden />
            Mandatory
          </Badge>
        )}
        {!flags.is_active && (
          <Badge variant="destructive">
            <EyeOffIcon data-icon="inline-start" aria-hidden />
            Hidden
          </Badge>
        )}
      </header>

      <div
        className={cn("flex flex-col gap-3", !flags.is_active && "opacity-70")}
      >
        <h3
          id={`question-${question.id}-text`}
          className="text-base leading-snug font-medium break-words"
        >
          {question.question_text}
        </h3>
        <OptionBars
          options={question.options}
          correctOptionIndex={question.correct_option_index}
          choiceCounts={stats.choice_counts}
        />
        {question.explanation && (
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">Explanation: </span>
            {question.explanation}
          </p>
        )}
      </div>

      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <div className="flex gap-1">
          <dt>Accuracy</dt>
          <dd
            className={cn(
              "font-medium tabular-nums",
              accuracyTextClass(stats.accuracy),
            )}
          >
            {formatPercent(stats.accuracy)}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Answers</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {answered}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Skipped</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {stats.skipped}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Rewatched first</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {stats.rewatched_before_answer}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Covers</dt>
          <dd>
            <a
              href={link(question.covered_start_sec)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-foreground tabular-nums underline-offset-2 hover:underline"
            >
              {formatTimestamp(question.covered_start_sec)}–
              {formatTimestamp(question.covered_end_sec)}
            </a>
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Importance</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {Math.round(question.importance_score * 10) / 10}/10
          </dd>
        </div>
      </dl>

      <div
        role="group"
        aria-label="Manage question"
        className="-mx-4 -mb-4 flex flex-wrap items-center gap-1.5 rounded-b-xl border-t bg-muted/50 px-4 py-2.5"
      >
        <Button
          size="sm"
          variant={flags.is_verified_by_lecturer ? "secondary" : "outline"}
          aria-pressed={flags.is_verified_by_lecturer}
          onClick={() =>
            toggle({ is_verified_by_lecturer: !flags.is_verified_by_lecturer })
          }
          className={cn(
            flags.is_verified_by_lecturer &&
              "text-emerald-700 dark:text-emerald-300",
          )}
        >
          <BadgeCheckIcon data-icon="inline-start" aria-hidden />
          Verify
        </Button>
        <Button
          size="sm"
          variant={flags.is_pinned_mandatory ? "secondary" : "outline"}
          aria-pressed={flags.is_pinned_mandatory}
          onClick={() =>
            toggle({ is_pinned_mandatory: !flags.is_pinned_mandatory })
          }
          className={cn(
            flags.is_pinned_mandatory && "text-amber-700 dark:text-amber-300",
          )}
        >
          <PinIcon data-icon="inline-start" aria-hidden />
          Pin Mandatory
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => toggle({ is_active: !flags.is_active })}
          aria-label={
            flags.is_active
              ? "Disable: hide this question from students"
              : "Enable: show this question to students"
          }
        >
          {flags.is_active ? (
            <EyeOffIcon data-icon="inline-start" aria-hidden />
          ) : (
            <EyeIcon data-icon="inline-start" aria-hidden />
          )}
          {flags.is_active ? "Disable" : "Enable"}
        </Button>

        <span className="ml-auto flex items-center gap-1.5">
          <QuestionFormDialog
            mode="edit"
            question={question}
            trigger={
              <Button size="sm" variant="ghost">
                <PencilIcon data-icon="inline-start" aria-hidden />
                Edit
              </Button>
            }
          />
          <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <AlertDialogTrigger
              render={<Button size="sm" variant="destructive" />}
            >
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this question?</AlertDialogTitle>
                <AlertDialogDescription>
                  &ldquo;{question.question_text}&rdquo; is removed together
                  with its rephrasings and anonymous answer statistics. This
                  can&apos;t be undone. To keep the statistics, disable the
                  question instead.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={deleting}
                  onClick={remove}
                >
                  {deleting ? (
                    <Loader2Icon
                      data-icon="inline-start"
                      className="animate-spin"
                      aria-hidden
                    />
                  ) : (
                    <Trash2Icon data-icon="inline-start" aria-hidden />
                  )}
                  Delete question
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </span>
      </div>
    </article>
  );
}
