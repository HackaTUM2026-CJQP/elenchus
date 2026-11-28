/**
 * The lecture summary card inside the player: the total score and one line
 * per quiz block, then "Review answers", "Retry mistakes", "Practice weak
 * areas" and the exports, each answered in the same card. It opens at the
 * end of the recording and from the popup's "Open Lecture Summary"
 * (`LectureController.openSummary`). UI labels are English; the questions
 * and explanations keep the lecture's language.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { cn } from "cn";
import { ArrowLeft, BookOpenCheck, RotateCcw, Sparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { QuizDataOut } from "@/lib/api-client";
import { collectAskedQuestions, isMistake } from "@/lib/export/asked-questions";
import { formatClock, formatPercent, pluralize } from "@/lib/format";
import {
  computeBlockScores,
  computeLectureScore,
  emptyLectureSession,
  type LectureSession,
} from "@/lib/session-store";

import { isPlainKey, trapTab } from "../dialog-keys";
import type { ContentActions, UiLecture } from "../store";
import { ExportPanel } from "./export-panel";
import { PracticeView } from "./practice-view";
import { RetryView } from "./retry-view";
import { ReviewList } from "./review-list";

type View = "overview" | "review" | "retry" | "practice";

const VIEW_TITLES: Record<Exclude<View, "overview">, string> = {
  review: "Review answers",
  retry: "Retry mistakes",
  practice: "Practice weak areas",
};

export function LectureSummary({
  lecture,
  session: storedSession,
  quizData,
  focusKey,
  actions,
}: {
  lecture: UiLecture;
  session: LectureSession | null;
  /** The lecture's questions; null until the backend answered. */
  quizData: QuizDataOut | null;
  focusKey: number;
  actions: ContentActions;
}) {
  const [view, setView] = useState<View>("overview");
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const session = storedSession ?? emptyLectureSession(lecture.tumStreamId);
  const language = quizData?.detected_language;
  const lectureTitle = lecture.title ?? quizData?.title ?? null;

  const asked = useMemo(
    () =>
      collectAskedQuestions({
        session,
        questions: quizData?.questions ?? [],
        recording: lecture,
        startOffsetSec: lecture.startOffsetSec,
      }),
    [session, quizData, lecture],
  );
  const score = computeLectureScore(session);
  const blocks = computeBlockScores(session).filter((entry) => entry.asked > 0);
  const mistakes = asked.items.filter((item) => isMistake(item.result));
  const fixedByRetry = mistakes.filter((item) => item.retry?.isCorrect).length;

  // Retry and practice rounds move the focus themselves.
  useEffect(() => {
    if (view === "overview" || view === "review") {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [view, focusKey]);

  function rewatch(recordingSec: number) {
    actions.seekToRecording(recordingSec);
    actions.closeSummary();
  }

  function backToOverview() {
    setView("overview");
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (trapTab(event, dialogRef.current)) {
      return;
    }
    if (isPlainKey(event) && event.key === "Escape") {
      event.preventDefault();
      if (view === "overview") {
        actions.closeSummary();
      } else {
        backToOverview();
      }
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
        className="m-auto flex w-full max-w-xl flex-col gap-4 rounded-xl bg-card p-4 text-card-foreground shadow-2xl ring-1 ring-foreground/10 @md:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-1">
            {view !== "overview" ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Back to the lecture summary"
                onClick={backToOverview}
                className="-ml-1 focus-visible:ring-ring/60"
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            ) : null}
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {view === "overview" ? "Lecture summary" : VIEW_TITLES[view]}
              </p>
              <h2
                id={titleId}
                ref={headingRef}
                tabIndex={-1}
                className="truncate text-lg font-semibold outline-none @md:text-xl"
              >
                {lectureTitle ?? `Lecture ${lecture.tumStreamId}`}
              </h2>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close the lecture summary"
            onClick={() => actions.closeSummary()}
            className="focus-visible:ring-ring/60"
          >
            <X aria-hidden="true" />
          </Button>
        </div>

        {view === "review" ? (
          <ReviewList
            items={asked.items}
            language={language}
            onRewatch={rewatch}
          />
        ) : null}

        {view === "retry" ? (
          <RetryView
            asked={asked.items}
            session={session}
            language={language}
            startOffsetSec={lecture.startOffsetSec}
            focusKey={focusKey}
            onRewatch={rewatch}
            onBack={backToOverview}
          />
        ) : null}

        {view === "practice" ? (
          <PracticeView
            asked={asked.items}
            tumStreamId={lecture.tumStreamId}
            language={language}
            startOffsetSec={lecture.startOffsetSec}
            focusKey={focusKey}
            onRewatch={rewatch}
            onBack={backToOverview}
          />
        ) : null}

        {view === "overview" && score.asked === 0 ? (
          <p className="text-sm text-muted-foreground">
            No quiz answered on this lecture yet. Quizzes appear at natural
            breaks while you watch.
          </p>
        ) : null}

        {view === "overview" && score.asked > 0 ? (
          <>
            <div>
              <p className="text-2xl font-semibold tabular-nums">
                {score.correct} of {score.answered} correct
                {score.accuracy !== null ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatPercent(score.accuracy)}
                  </span>
                ) : null}
              </p>
              {score.skipped > 0 || fixedByRetry > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {[
                    score.skipped > 0
                      ? `${pluralize(score.skipped, "question")} skipped`
                      : null,
                    fixedByRetry > 0
                      ? `${fixedByRetry} of ${pluralize(mistakes.length, "mistake")} now answered correctly`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
            </div>

            <ol className="grid gap-1.5" aria-label="Quizzes in this lecture">
              {blocks.map((entry, index) => {
                const playerSec = Math.max(
                  0,
                  entry.block.triggerTimeSec - lecture.startOffsetSec,
                );
                return (
                  <li
                    key={entry.block.id}
                    className="flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-2 text-sm"
                  >
                    <span className="font-medium">Quiz {index + 1}</span>
                    <button
                      type="button"
                      onClick={() => rewatch(entry.block.triggerTimeSec)}
                      className="rounded font-mono text-xs text-muted-foreground tabular-nums underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/60"
                      aria-label={`Jump to ${formatClock(playerSec)}`}
                    >
                      {formatClock(playerSec)}
                    </button>
                    <span
                      className={cn(
                        "ml-auto tabular-nums",
                        entry.answered > 0 && entry.correct === entry.answered
                          ? "text-emerald-700 dark:text-emerald-400"
                          : undefined,
                      )}
                    >
                      {entry.correct} of {entry.asked} correct
                      {entry.skipped > 0 ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {entry.skipped} skipped
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ol>

            {quizData === null ? (
              <p className="text-sm text-muted-foreground">
                Your answers are saved. Reviewing, practicing and exporting need
                the questions from the quiz server, which can't be reached right
                now.
              </p>
            ) : (
              <>
                {asked.unavailable > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {pluralize(asked.unavailable, "question")} you answered{" "}
                    {asked.unavailable === 1 ? "was" : "were"} removed by the
                    lecturer and {asked.unavailable === 1 ? "isn't" : "aren't"}{" "}
                    listed.
                  </p>
                ) : null}
                {asked.items.length > 0 ? (
                  <>
                    <div className="grid gap-2 @md:grid-cols-3">
                      <Button
                        variant="outline"
                        onClick={() => setView("review")}
                      >
                        <BookOpenCheck aria-hidden="true" />
                        Review answers
                      </Button>
                      {mistakes.length > 0 ? (
                        <Button
                          variant="outline"
                          onClick={() => setView("retry")}
                        >
                          <RotateCcw aria-hidden="true" />
                          Retry mistakes ({mistakes.length})
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        onClick={() => setView("practice")}
                      >
                        <Sparkles aria-hidden="true" />
                        Practice weak areas
                      </Button>
                    </div>
                    {mistakes.length === 0 ? (
                      <p className="-mt-2 text-xs text-muted-foreground">
                        No mistakes to retry. Practice still writes new
                        questions on the topics you were asked about.
                      </p>
                    ) : null}
                    <ExportPanel
                      items={asked.items}
                      courseSlug={lecture.courseSlug}
                      tumStreamId={lecture.tumStreamId}
                      lectureTitle={lectureTitle}
                      container={() => dialogRef.current}
                    />
                  </>
                ) : null}
              </>
            )}
          </>
        ) : null}

        {view === "overview" ? (
          <div className="flex justify-end">
            <Button
              variant={score.asked > 0 ? "ghost" : "default"}
              onClick={() => actions.closeSummary()}
              className="focus-visible:ring-ring/60"
            >
              Close
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
