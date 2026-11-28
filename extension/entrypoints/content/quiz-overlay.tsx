/**
 * The quiz card in the middle of the paused player: one question at a time
 * with instant feedback, then the block summary ("2 of 3 correct").
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "cn";
import {
  ArrowRight,
  BadgeCheck,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatClock, formatPercent, OPTION_LETTERS } from "@/lib/format";
import {
  currentQuestion,
  flowScore,
  type QuestionResult,
  type QuizFlowState,
  type QuizQuestion,
} from "@/lib/quiz/quiz-flow";
import type { LectureScore, QuestionFeedbackRecord } from "@/lib/session-store";

import {
  AccuracyMeter,
  AnswerOption,
  CARD_BODY,
  CARD_FOOTER,
  CARD_HEADER,
  FeedbackNote,
  optionState,
  ResultList,
} from "./answer-ui";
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
  /** Show the thumbs up/down ("Share anonymous stats" is on). */
  feedbackEnabled: boolean;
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
  feedbackEnabled,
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
    <div className="pointer-events-auto absolute inset-0 flex overflow-y-auto bg-black/55 p-2 backdrop-blur-xs backdrop-brightness-50 @md:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="m-auto flex w-full max-w-xl flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl ring-1 ring-foreground/10"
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
            feedbackEnabled={feedbackEnabled}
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
    <span className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/10 px-2 text-xs font-medium text-primary-ink dark:bg-primary/20">
      <BadgeCheck className="size-3.5" aria-hidden="true" />
      Verified by Lecturer
    </span>
  ) : (
    <span className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-2 text-xs font-medium text-muted-foreground">
      <Sparkles className="size-3.5" aria-hidden="true" />
      AI-generated
    </span>
  );
}

/** The student's score on the whole lecture, once there is one. */
function ScoreChip({ score }: { score: LectureScore }) {
  if (score.accuracy === null) {
    return null;
  }
  const label = `Lecture score: ${formatPercent(score.accuracy)} correct`;
  return (
    <span
      className="inline-flex h-6 items-center rounded-md bg-muted px-2 text-xs font-medium text-muted-foreground tabular-nums"
      title={label}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">Score {formatPercent(score.accuracy)}</span>
    </span>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden="true"
      className="ml-0.5 hidden rounded border border-current/30 px-1 font-sans text-[0.6875rem] leading-4 opacity-80 @md:inline"
    >
      {children}
    </kbd>
  );
}

/** One short bar per question: answered ones in their result color. */
function Progress({ quiz }: { quiz: QuizFlowState }) {
  return (
    <span className="flex gap-1" aria-hidden="true">
      {quiz.results.map((result, index) => (
        <span
          key={quiz.questions[index]?.id ?? index}
          className={cn(
            "h-1 w-5 rounded-full",
            result === "correct" && "bg-correct",
            result === "wrong" && "bg-wrong",
            result === "skipped" && "bg-muted-foreground/40",
            result === null &&
              (index === quiz.index ? "bg-navy" : "bg-foreground/12"),
          )}
        />
      ))}
    </span>
  );
}

function QuestionView({
  quiz,
  question,
  lectureScore,
  feedback,
  feedbackEnabled,
  titleId,
  focusKey,
  actions,
}: {
  quiz: QuizFlowState;
  question: QuizQuestion;
  lectureScore: LectureScore;
  feedback: QuestionFeedbackRecord | undefined;
  feedbackEnabled: boolean;
  titleId: string;
  focusKey: number;
  actions: ContentActions;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  const answered = quiz.phase === "feedback";
  const showFeedback = answered && feedbackEnabled;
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
      <div className={CARD_HEADER}>
        <div className="flex items-center gap-3">
          <p id={titleId} className="text-sm font-semibold">
            Question {quiz.index + 1} of {quiz.questions.length}
          </p>
          <Progress quiz={quiz} />
        </div>
        <div className="flex items-center gap-1.5">
          <SourceBadge question={question} />
          {showFeedback ? (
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

      <div className={CARD_BODY}>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-base leading-snug font-semibold outline-none @md:text-[1.0625rem]"
        >
          {question.question_text}
        </h2>

        {showFeedback ? (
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
          {quiz.order.map((optionIndex, displayIndex) => (
            <AnswerOption
              key={`${question.id}-${optionIndex}`}
              letter={OPTION_LETTERS[displayIndex] ?? ""}
              text={question.options[optionIndex] ?? ""}
              state={optionState(
                answered,
                optionIndex === question.correct_option_index,
                optionIndex === selected,
              )}
              isSelected={optionIndex === selected}
              disabled={answered}
              onClick={() => actions.answer(displayIndex)}
            />
          ))}
        </div>

        <div
          id={`${titleId}-feedback`}
          role="status"
          aria-live="polite"
          className="empty:hidden"
        >
          {answered ? (
            <FeedbackNote
              correct={correct}
              correctLetter={OPTION_LETTERS[correctDisplay] ?? ""}
              explanation={question.explanation}
              action={
                showFeedback && feedback?.vote === "down" && !reasonOpen ? (
                  <button
                    type="button"
                    onClick={() => setReasonOpen(true)}
                    className="rounded px-1.5 py-0.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                  >
                    {feedback.reason || feedback.comment
                      ? "Edit reason"
                      : "Add reason"}
                  </button>
                ) : null
              }
            />
          ) : null}
        </div>
      </div>

      <div className={CARD_FOOTER}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => actions.rewatch()}
          className="-ml-1.5 text-primary-ink hover:bg-primary/8 hover:text-primary-ink"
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
            className="text-muted-foreground"
          >
            <SkipForward aria-hidden="true" />
            Skip quiz
            <Kbd>Esc</Kbd>
          </Button>
          {answered ? (
            <Button
              ref={nextRef}
              size="lg"
              onClick={() => actions.next()}
              aria-keyshortcuts="Enter"
              className="px-3.5"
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
  const accuracy = score.answered > 0 ? score.correct / score.answered : null;
  const toRevisit = quiz.results.filter(
    (result: QuestionResult | null) => result !== "correct",
  ).length;

  useEffect(() => {
    continueRef.current?.focus({ preventScroll: true });
  }, [focusKey]);

  return (
    <>
      <div className={CARD_HEADER}>
        <p className="text-sm font-semibold">Quiz complete</p>
        <p className="text-caption text-muted-foreground tabular-nums">
          Paused at {formatClock(quiz.resumeAtPlayerSec)}
        </p>
      </div>

      <div className={CARD_BODY}>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <h2
            id={titleId}
            className="text-xl font-semibold tabular-nums @md:text-2xl"
          >
            {score.correct} of {score.total} correct
          </h2>
          {accuracy !== null ? (
            <AccuracyMeter fraction={accuracy} className="pb-1" />
          ) : null}
        </div>
        <ResultList
          items={quiz.questions.map((question, index) => ({
            key: question.id,
            text: question.question_text,
            result: quiz.results[index] ?? null,
          }))}
        />
      </div>

      <div className={CARD_FOOTER}>
        <p className="text-caption text-muted-foreground">
          {toRevisit > 0
            ? "Mistakes and skipped questions come back in the lecture summary."
            : "Every answer correct."}
        </p>
        <Button
          ref={continueRef}
          size="lg"
          onClick={() => actions.continueWatching()}
          aria-keyshortcuts="Enter"
          className="ml-auto px-3.5"
        >
          <Play aria-hidden="true" />
          Continue watching
          <Kbd>Enter</Kbd>
        </Button>
      </div>
    </>
  );
}
