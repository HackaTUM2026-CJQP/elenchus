/**
 * The quiz card in the middle of the paused player: one question at a time
 * with instant feedback, then the block summary ("2 of 3 correct").
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "cn";
import {
  ArrowRight,
  BadgeCheck,
  CircleCheck,
  CircleX,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatPercent, OPTION_LETTERS } from "@/lib/format";
import {
  currentQuestion,
  flowScore,
  type QuestionResult,
  type QuizFlowState,
  type QuizQuestion,
} from "@/lib/quiz/quiz-flow";
import type { LectureScore, QuestionFeedbackRecord } from "@/lib/session-store";

import { isOwnEnterTarget, isPlainKey, trapTab } from "./dialog-keys";
import {
  DownvoteReasonPanel,
  QuestionFeedbackCorner,
} from "./question-feedback";
import type { ContentActions } from "./store";

export interface QuizOverlayProps {
  quiz: QuizFlowState;
  /** The student's score on the whole lecture so far. */
  lectureScore: LectureScore;
  /** Student's feedback per question ID, stored locally. */
  feedbackByQuestion: Record<string, QuestionFeedbackRecord>;
  /** Changes when the card should take the focus again. */
  focusKey: number;
  actions: ContentActions;
}

const OPTION_KEYS: Record<string, number> = {
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  a: 0,
  b: 1,
  c: 2,
  d: 3,
};

export function QuizOverlay({
  quiz,
  lectureScore,
  feedbackByQuestion,
  focusKey,
  actions,
}: QuizOverlayProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const question = currentQuestion(quiz);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (trapTab(event, dialogRef.current)) {
      return;
    }
    if (!isPlainKey(event)) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (quiz.phase === "summary") {
        actions.continueWatching();
      } else {
        actions.skip();
      }
      return;
    }
    if (event.key === "Enter") {
      // Buttons answer Enter themselves (the focused option, Next, ...).
      if (isOwnEnterTarget(event.target)) {
        return;
      }
      event.preventDefault();
      if (quiz.phase === "feedback") {
        actions.next();
      } else if (quiz.phase === "summary") {
        actions.continueWatching();
      }
      return;
    }
    const optionIndex = OPTION_KEYS[event.key.toLowerCase()];
    if (
      quiz.phase === "question" &&
      optionIndex !== undefined &&
      question &&
      optionIndex < question.options.length
    ) {
      event.preventDefault();
      actions.answer(optionIndex);
    }
  }

  return (
    <div className="pointer-events-auto absolute inset-0 flex overflow-y-auto bg-black/55 p-2 backdrop-blur-[2px] @md:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="m-auto flex w-full max-w-xl flex-col gap-3 rounded-xl bg-card p-4 text-card-foreground shadow-2xl ring-1 ring-foreground/10 @md:gap-4 @md:p-5"
      >
        {quiz.phase === "summary" ? (
          <BlockSummary
            quiz={quiz}
            titleId={titleId}
            focusKey={focusKey}
            actions={actions}
          />
        ) : question ? (
          <QuestionView
            key={question.id}
            quiz={quiz}
            question={question}
            lectureScore={lectureScore}
            feedback={feedbackByQuestion[question.id]}
            titleId={titleId}
            focusKey={focusKey}
            actions={actions}
          />
        ) : null}
      </div>
    </div>
  );
}

function SourceBadge({ question }: { question: QuizQuestion }) {
  const verified =
    question.source === "lecturer" || question.is_verified_by_lecturer;
  return verified ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/12 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
      <BadgeCheck className="size-3.5" aria-hidden="true" />
      Verified by Lecturer
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-violet-600/12 px-2 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">
      <Sparkles className="size-3.5" aria-hidden="true" />
      AI-generated
    </span>
  );
}

function ScoreChip({ score }: { score: LectureScore }) {
  const label =
    score.accuracy === null
      ? "No lecture score yet"
      : `Lecture score: ${formatPercent(score.accuracy)} correct`;
  return (
    <span
      className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums"
      title={label}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">
        {score.accuracy === null ? "–" : formatPercent(score.accuracy)}
      </span>
    </span>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden="true"
      className="ml-1 hidden rounded border border-current/25 px-1 font-sans text-[0.7rem] leading-4 opacity-70 @md:inline"
    >
      {children}
    </kbd>
  );
}

function QuestionView({
  quiz,
  question,
  lectureScore,
  feedback,
  titleId,
  focusKey,
  actions,
}: {
  quiz: QuizFlowState;
  question: QuizQuestion;
  lectureScore: LectureScore;
  feedback: QuestionFeedbackRecord | undefined;
  titleId: string;
  focusKey: number;
  actions: ContentActions;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  const answered = quiz.phase === "feedback";
  const isLast =
    quiz.results.findIndex(
      (result, index) => index > quiz.index && result === null,
    ) === -1;

  // A new question puts the focus on its text so screen readers read it;
  // the feedback puts it on "Next", so Enter moves on.
  useEffect(() => {
    if (answered) {
      nextRef.current?.focus({ preventScroll: true });
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [answered, focusKey, question.id]);

  const selected = quiz.selectedOptionIndex;
  const correct = selected === question.correct_option_index;
  const correctDisplay = quiz.order.indexOf(question.correct_option_index);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          id={titleId}
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Question {quiz.index + 1} of {quiz.questions.length}
        </p>
        <div className="flex items-center gap-1.5">
          <SourceBadge question={question} />
          {answered ? (
            <QuestionFeedbackCorner
              questionId={question.id}
              feedback={feedback}
              onSubmit={(id, payload) => {
                setReasonOpen(payload.vote === "down");
                actions.submitFeedback(id, payload);
              }}
              onClear={(id) => {
                setReasonOpen(false);
                actions.clearFeedback(id);
              }}
            />
          ) : null}
          <ScoreChip score={lectureScore} />
        </div>
      </div>

      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-base leading-snug font-semibold outline-none @md:text-lg"
      >
        {question.question_text}
      </h2>

      {answered ? (
        <DownvoteReasonPanel
          key={`${question.id}-${feedback?.vote ?? "none"}`}
          questionId={question.id}
          feedback={feedback}
          open={reasonOpen}
          onClose={() => setReasonOpen(false)}
          onSubmit={(id, payload) => actions.submitFeedback(id, payload)}
        />
      ) : null}

      <div
        role="group"
        aria-label="Answer options"
        className="grid gap-2"
        aria-describedby={answered ? `${titleId}-feedback` : undefined}
      >
        {quiz.order.map((optionIndex, displayIndex) => {
          const text = question.options[optionIndex] ?? "";
          const isCorrectOption = optionIndex === question.correct_option_index;
          const isSelected = optionIndex === selected;
          const letter = OPTION_LETTERS[displayIndex] ?? "";
          let state: "idle" | "correct" | "wrong" | "dim" = "idle";
          if (answered) {
            state = isCorrectOption ? "correct" : isSelected ? "wrong" : "dim";
          }
          return (
            <button
              key={`${question.id}-${optionIndex}`}
              type="button"
              disabled={answered}
              onClick={() => actions.answer(displayIndex)}
              aria-label={`${letter}: ${text}${
                state === "correct"
                  ? isSelected
                    ? " (your answer, correct)"
                    : " (correct answer)"
                  : state === "wrong"
                    ? " (your answer, wrong)"
                    : ""
              }`}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:cursor-default @md:text-base",
                state === "idle" &&
                  "border-border bg-background hover:border-foreground/30 hover:bg-muted",
                state === "correct" &&
                  "border-emerald-600 bg-emerald-600/12 text-emerald-900 dark:text-emerald-100",
                state === "wrong" &&
                  "border-red-600 bg-red-600/12 text-red-900 dark:text-red-100",
                state === "dim" && "border-border bg-background opacity-55",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold",
                  state === "correct" &&
                    "border-emerald-600 bg-emerald-600 text-white",
                  state === "wrong" && "border-red-600 bg-red-600 text-white",
                )}
              >
                {state === "correct" ? (
                  <CircleCheck className="size-4" />
                ) : state === "wrong" ? (
                  <CircleX className="size-4" />
                ) : (
                  letter
                )}
              </span>
              <span className="min-w-0 pt-0.5 break-words">{text}</span>
            </button>
          );
        })}
      </div>

      <div id={`${titleId}-feedback`} role="status" aria-live="polite">
        {answered ? (
          <div
            className={cn(
              "rounded-lg border-l-4 px-3 py-2 text-sm",
              correct
                ? "border-emerald-600 bg-emerald-600/8"
                : "border-red-600 bg-red-600/8",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold">
                {correct
                  ? "Correct!"
                  : `Not quite. The correct answer is ${
                      OPTION_LETTERS[correctDisplay] ?? ""
                    }.`}
              </p>
              {feedback?.vote === "down" && !reasonOpen ? (
                <button
                  type="button"
                  onClick={() => setReasonOpen(true)}
                  className="rounded px-1.5 py-0.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                >
                  {feedback.reason || feedback.comment
                    ? "Edit reason"
                    : "Add reason"}
                </button>
              ) : null}
            </div>
            {question.explanation ? (
              <p className="mt-1 leading-relaxed text-muted-foreground">
                {question.explanation}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => actions.rewatch()}
          className="focus-visible:ring-ring/60"
        >
          <RotateCcw aria-hidden="true" />
          {answered ? "Rewatch this part" : "Unsure? Rewatch this part"}
        </Button>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => actions.skip()}
            aria-keyshortcuts="Escape"
            className="text-muted-foreground focus-visible:ring-ring/60"
          >
            <SkipForward aria-hidden="true" />
            Skip quiz
            <Kbd>Esc</Kbd>
          </Button>
          {answered ? (
            <Button
              ref={nextRef}
              onClick={() => actions.next()}
              aria-keyshortcuts="Enter"
              className="focus-visible:ring-ring/60"
            >
              {isLast ? "See results" : "Next question"}
              <ArrowRight aria-hidden="true" />
              <Kbd>Enter</Kbd>
            </Button>
          ) : null}
        </div>
      </div>
    </>
  );
}

const RESULT_LABELS: Record<QuestionResult, string> = {
  correct: "correct",
  wrong: "wrong",
  skipped: "skipped",
};

function BlockSummary({
  quiz,
  titleId,
  focusKey,
  actions,
}: {
  quiz: QuizFlowState;
  titleId: string;
  focusKey: number;
  actions: ContentActions;
}) {
  const continueRef = useRef<HTMLButtonElement>(null);
  const score = flowScore(quiz);

  useEffect(() => {
    continueRef.current?.focus({ preventScroll: true });
  }, [focusKey]);

  return (
    <>
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Quiz complete
      </p>
      <h2 id={titleId} className="text-lg font-semibold @md:text-xl">
        {score.correct} of {score.total} correct
      </h2>
      <ol className="flex flex-wrap gap-2" aria-label="Results per question">
        {quiz.results.map((result, index) => {
          const label = `Question ${index + 1}: ${
            result ? RESULT_LABELS[result] : "not answered"
          }`;
          return (
            <li
              key={quiz.questions[index]?.id ?? index}
              className={cn(
                "size-3 rounded-full",
                result === "correct" && "bg-emerald-600",
                result === "wrong" && "bg-red-600",
                (result === "skipped" || result === null) &&
                  "bg-muted-foreground/40",
              )}
              title={label}
            >
              <span className="sr-only">{label}</span>
            </li>
          );
        })}
      </ol>
      {score.skipped > 0 ? (
        <p className="text-sm text-muted-foreground">
          {score.skipped} skipped. Skipped questions come back in the lecture
          summary.
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          ref={continueRef}
          onClick={() => actions.continueWatching()}
          aria-keyshortcuts="Enter"
          className="focus-visible:ring-ring/60"
        >
          <Play aria-hidden="true" />
          Continue watching
          <Kbd>Enter</Kbd>
        </Button>
      </div>
    </>
  );
}
