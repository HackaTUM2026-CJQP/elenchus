"use client";

import { startTransition, useId, useOptimistic, useState } from "react";

import {
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { OptionDistribution } from "@/components/questions/option-distribution";
import { QuestionFormDialog } from "@/components/questions/question-form-dialog";
import {
  QuestionSource,
  QuestionStatusBadges,
  type QuestionFlags,
} from "@/components/questions/question-status-badges";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";

import { answeredCount } from "@/lib/accuracy";
import { deleteQuestion } from "@/lib/actions/questions";
import type { QuestionWithStats } from "@/lib/api-client";
import {
  formatPercent,
  formatTimestamp,
  humanizeTopic,
  pluralize,
  tumLiveUrl,
} from "@/lib/format";
import { closeQuestion } from "@/lib/question-selection";

function SettingRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p
          id={`${id}-description`}
          className="text-caption text-muted-foreground"
        >
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next)}
        aria-describedby={`${id}-description`}
        className="mt-0.5"
      />
    </div>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function QuestionDetails({
  question,
  courseSlug,
  position,
  total,
  onPrevious,
  onNext,
  onFlagsChange,
}: {
  question: QuestionWithStats;
  courseSlug: string;
  position: number;
  total: number;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onFlagsChange: (patch: Partial<QuestionFlags>) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useOptimistic(false);

  const { stats } = question;
  const answered = answeredCount(question);
  const link = (seconds: number) =>
    tumLiveUrl(courseSlug, question.tum_stream_id, seconds);

  function remove() {
    startTransition(async () => {
      setDeleting(true);
      const result = await deleteQuestion(question.id);
      startTransition(() => setConfirmOpen(false));
      if (result.ok) {
        closeQuestion();
        toast.success("Question deleted");
      } else {
        toast.error("Couldn't delete the question", {
          description: result.message,
        });
      }
    });
  }

  return (
    <>
      <div className="flex flex-col gap-4 border-b px-4 pt-4 pb-5 sm:px-6">
        <div className="flex items-center gap-1 pr-10">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Previous question"
            disabled={!onPrevious}
            onClick={() => onPrevious?.()}
          >
            <ChevronUpIcon aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Next question"
            disabled={!onNext}
            onClick={() => onNext?.()}
          >
            <ChevronDownIcon aria-hidden />
          </Button>
          <span className="ml-2 text-caption text-muted-foreground tabular-nums">
            Question {position} of {total}
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
            <a
              href={link(question.answer_timestamp_sec)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md font-medium text-foreground tabular-nums underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <PlayIcon className="size-3.5" aria-hidden />
              {formatTimestamp(question.answer_timestamp_sec)}
              <span className="sr-only">: open in TUM Live (new tab)</span>
            </a>
            <span aria-hidden>·</span>
            <span>{humanizeTopic(question.topic_tag)}</span>
          </p>
          <SheetTitle className="text-lg leading-snug font-semibold break-words">
            {question.question_text}
          </SheetTitle>
          <SheetDescription className="sr-only">
            Answer statistics, explanation and quiz settings of this question.
          </SheetDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <QuestionStatusBadges flags={question} />
            <QuestionSource source={question.source} />
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-8 overflow-y-auto px-4 py-6 sm:px-6">
        <Section
          title="How students answered"
          aside={
            <span className="text-caption text-muted-foreground tabular-nums">
              {answered > 0 ? (
                <>
                  <span className="font-semibold text-foreground">
                    {formatPercent(stats.accuracy)}
                  </span>{" "}
                  correct · {pluralize(answered, "answer")}
                </>
              ) : (
                "No answers yet"
              )}
            </span>
          }
        >
          <OptionDistribution
            options={question.options}
            correctOptionIndex={question.correct_option_index}
            choiceCounts={stats.choice_counts}
          />
        </Section>

        <Section title="In the quiz">
          <div className="divide-y rounded-xl border">
            <SettingRow
              label="Verified"
              description="You checked the question and its answer."
              checked={question.is_verified_by_lecturer}
              onCheckedChange={(checked) =>
                onFlagsChange({ is_verified_by_lecturer: checked })
              }
            />
            <SettingRow
              label="Mandatory"
              description="Students always get this question at its pause."
              checked={question.is_pinned_mandatory}
              onCheckedChange={(checked) =>
                onFlagsChange({ is_pinned_mandatory: checked })
              }
            />
            <SettingRow
              label="Shown to students"
              description="Hidden questions are never asked; their statistics stay."
              checked={question.is_active}
              onCheckedChange={(checked) =>
                onFlagsChange({ is_active: checked })
              }
            />
          </div>
        </Section>

        {question.explanation && (
          <Section title="Explanation shown to students">
            <p className="text-sm leading-relaxed">{question.explanation}</p>
          </Section>
        )}

        <Section title="Details">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Fact label="Covers">
              <a
                href={link(question.covered_start_sec)}
                target="_blank"
                rel="noreferrer"
                className="underline-offset-4 hover:underline"
              >
                {formatTimestamp(question.covered_start_sec)}–
                {formatTimestamp(question.covered_end_sec)}
              </a>
            </Fact>
            <Fact label="Importance">
              {Math.round(question.importance_score * 10) / 10} / 10
            </Fact>
            <Fact label="Attempts">{stats.attempts}</Fact>
            <Fact label="Skipped">{stats.skipped}</Fact>
            <Fact label="Replayed before answering">
              {stats.rewatched_before_answer}
            </Fact>
          </dl>
        </Section>
      </div>

      <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-3 sm:px-6">
        <QuestionFormDialog
          mode="edit"
          question={question}
          trigger={
            <Button variant="outline">
              <PencilIcon data-icon="inline-start" aria-hidden />
              Edit question
            </Button>
          }
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="ml-auto"
                aria-label="More actions"
              />
            }
          >
            <MoreHorizontalIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-48">
            <DropdownMenuItem
              render={
                <a
                  href={link(question.answer_timestamp_sec)}
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              <ExternalLinkIcon aria-hidden />
              Watch in TUM Live
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setConfirmOpen(true)}
            >
              <Trash2Icon aria-hidden />
              Delete question
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this question?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{question.question_text}&rdquo; is removed together with
              its rephrasings and anonymous answer statistics. This can&apos;t
              be undone. To keep the statistics, hide the question instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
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
    </>
  );
}
