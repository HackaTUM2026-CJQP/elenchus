/**
 * The lecture summary card inside the player: the total score and one line
 * per quiz block, then "Review answers", "Retry mistakes", "Practice weak
 * areas" and the exports, each answered in the same card. It opens at the
 * end of the recording and from the popup's "Open Lecture Summary"
 * (`LectureController.openSummary`); "Start quizzes over" at the bottom
 * forgets the progress, so the quizzes pause the video again. "Rewatch at"
 * inside a view hides the card behind a "Back to …" pill while the lecture
 * plays, so the student returns to the same question. UI labels are
 * English; the questions and explanations keep the lecture's language.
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
import {
  ArrowLeft,
  BookOpenCheck,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";

import { StartOverPanel } from "@/components/start-over-panel";
import { Button } from "@/components/ui/button";

import type { QuizDataOut } from "@/lib/api-client";
import { collectAskedQuestions, isMistake } from "@/lib/export/asked-questions";
import { formatClock, pluralize } from "@/lib/format";
import {
  computeBlockScores,
  computeLectureScore,
  emptyLectureSession,
  type LectureSession,
} from "@/lib/session-store";

import { AccuracyMeter } from "../answer-ui";
import { isPlainKey, trapTab } from "../dialog-keys";
import type { ContentActions, UiLecture } from "../store";
import { BackToSummaryPill } from "./back-to-summary-pill";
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
  canStartOver,
  quizzesEnabled,
  rewatching,
  focusKey,
  actions,
}: {
  lecture: UiLecture;
  session: LectureSession | null;
  /** The lecture's questions; null until the backend answered. */
  quizData: QuizDataOut | null;
  /** False when no quiz could come back (the course has no lecturer
   * consent): starting over would only delete the answers. */
  canStartOver: boolean;
  /** Quizzes are on for this lecture, so they pause the video again after
   * starting over. */
  quizzesEnabled: boolean;
  /** The card waits behind its "Back to …" pill while the student
   * rewatches; it stays mounted, so a round keeps its place. */
  rewatching: boolean;
  focusKey: number;
  actions: ContentActions;
}) {
  const [view, setView] = useState<View>("overview");
  /** The student just started the quizzes over from this summary. */
  const [startedOver, setStartedOver] = useState(false);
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

  /** The overview's "Paused at" times: watch on from there. */
  function jumpTo(recordingSec: number) {
    actions.seekToRecording(recordingSec);
    actions.closeSummary();
  }

  /** "Rewatch at" in a view: come back to it afterwards. */
  function rewatch(recordingSec: number) {
    actions.rewatchFromSummary(recordingSec);
  }

  function backToOverview() {
    setView("overview");
  }

  async function startOver() {
    // Set first, so the empty overview never shows "No quiz answered yet"
    // between the reset and this line.
    setStartedOver(true);
    try {
      await actions.resetProgress();
    } catch (error) {
      console.error("Could not start the quizzes over:", error);
      setStartedOver(false);
      throw new Error("Your answers could not be deleted. Try again.", {
        cause: error,
      });
    }
    headingRef.current?.focus({ preventScroll: true });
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
    <>
      <div
        inert={rewatching}
        className={cn(
          "pointer-events-auto absolute inset-0 flex overflow-y-auto bg-black/55 p-2 backdrop-blur-xs backdrop-brightness-50 @md:p-4",
          rewatching && "invisible",
        )}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={onKeyDown}
          className="m-auto flex w-full max-w-xl flex-col gap-4 rounded-xl bg-card px-4 pt-4 pb-5 text-card-foreground shadow-2xl ring-1 ring-foreground/10 @md:px-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-1">
              {view !== "overview" ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Back to the lecture summary"
                  onClick={backToOverview}
                  className="-ml-1.5"
                >
                  <ArrowLeft aria-hidden="true" />
                </Button>
              ) : null}
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-caption font-medium text-muted-foreground">
                  {view === "overview" ? "Lecture summary" : VIEW_TITLES[view]}
                </p>
                <h2
                  id={titleId}
                  ref={headingRef}
                  tabIndex={-1}
                  className="truncate text-lg font-semibold tracking-tight outline-none @md:text-xl"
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
              className="-mr-1.5 text-muted-foreground"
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

          {view === "overview" && score.asked === 0 && startedOver ? (
            quizzesEnabled ? (
              <>
                <p className="text-sm text-muted-foreground">
                  The quizzes start over. Each one pauses the video again when
                  you watch past it.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={() => actions.closeSummary()}
                  >
                    Close
                  </Button>
                  <Button size="lg" onClick={() => actions.watchFromStart()}>
                    <Play aria-hidden="true" />
                    Watch from the start
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Your answers on this lecture are deleted. Quizzes are off for
                  this lecture: turn them on in the extension&apos;s popup to be
                  asked again.
                </p>
                <div className="flex justify-end">
                  <Button size="lg" onClick={() => actions.closeSummary()}>
                    Close
                  </Button>
                </div>
              </>
            )
          ) : null}

          {view === "overview" && score.asked === 0 && !startedOver ? (
            <>
              <p className="text-sm text-muted-foreground">
                No quiz answered on this lecture yet. Quizzes appear at natural
                breaks while you watch.
              </p>
              <div className="flex justify-end">
                <Button size="lg" onClick={() => actions.closeSummary()}>
                  Close
                </Button>
              </div>
            </>
          ) : null}

          {view === "overview" && score.asked > 0 ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
                <div className="flex flex-col gap-0.5">
                  <p className="text-2xl font-semibold tabular-nums">
                    {score.correct} of {score.answered} correct
                  </p>
                  {mistakes.length > 0 ||
                  score.skipped > 0 ||
                  fixedByRetry > 0 ? (
                    <p className="text-caption text-muted-foreground">
                      {[
                        mistakes.length > fixedByRetry
                          ? `${pluralize(mistakes.length - fixedByRetry, "question")} to revisit`
                          : null,
                        score.skipped > 0 ? `${score.skipped} skipped` : null,
                        fixedByRetry > 0
                          ? `${fixedByRetry} of ${pluralize(mistakes.length, "mistake")} now answered correctly`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  ) : null}
                </div>
                {score.accuracy !== null ? (
                  <AccuracyMeter fraction={score.accuracy} className="pb-1" />
                ) : null}
              </div>

              <div className="overflow-hidden rounded-lg border">
                <div
                  aria-hidden="true"
                  className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center gap-3 border-b bg-muted/60 px-3 py-2 text-xs text-muted-foreground @md:grid-cols-[minmax(0,1fr)_5rem_7.5rem_4.5rem]"
                >
                  <span>Quiz</span>
                  <span>Paused at</span>
                  <span className="hidden @md:block">Correct</span>
                  <span className="text-right">Answers</span>
                </div>
                <ol aria-label="Quizzes in this lecture" className="divide-y">
                  {blocks.map((entry, index) => {
                    const playerSec = Math.max(
                      0,
                      entry.block.triggerTimeSec - lecture.startOffsetSec,
                    );
                    return (
                      <li
                        key={entry.block.id}
                        className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center gap-3 px-3 py-2.5 text-sm @md:grid-cols-[minmax(0,1fr)_5rem_7.5rem_4.5rem]"
                      >
                        <span className="font-medium">Quiz {index + 1}</span>
                        <button
                          type="button"
                          onClick={() => jumpTo(entry.block.triggerTimeSec)}
                          className="-ml-1.5 inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 font-medium tabular-nums outline-none hover:bg-muted hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50"
                          aria-label={`Jump to ${formatClock(playerSec)}`}
                        >
                          <Play
                            className="size-3 fill-current text-muted-foreground"
                            aria-hidden="true"
                          />
                          {formatClock(playerSec)}
                        </button>
                        <span className="hidden @md:block">
                          {entry.accuracy !== null ? (
                            <AccuracyMeter
                              fraction={entry.accuracy}
                              barClassName="w-12"
                            />
                          ) : (
                            <span className="text-caption text-muted-foreground">
                              Skipped
                            </span>
                          )}
                        </span>
                        <span className="text-right text-muted-foreground tabular-nums">
                          {entry.correct} of {entry.asked}
                          {entry.skipped > 0 ? (
                            <span className="sr-only">
                              , {entry.skipped} skipped
                            </span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {quizData === null ? (
                <p className="text-sm text-muted-foreground">
                  Your answers are saved. Reviewing, practicing and exporting
                  need the questions from the quiz server, which can't be
                  reached right now.
                </p>
              ) : (
                <>
                  {asked.unavailable > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {pluralize(asked.unavailable, "question")} you answered{" "}
                      {asked.unavailable === 1 ? "was" : "were"} removed by the
                      lecturer and{" "}
                      {asked.unavailable === 1 ? "isn't" : "aren't"} listed.
                    </p>
                  ) : null}
                  {asked.items.length > 0 ? (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {mistakes.length > 0 ? (
                          <Button
                            size="lg"
                            onClick={() => setView("retry")}
                            className="flex-auto px-3"
                          >
                            <RotateCcw aria-hidden="true" />
                            Retry mistakes ({mistakes.length})
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="lg"
                          onClick={() => setView("review")}
                          className="flex-auto px-3"
                        >
                          <BookOpenCheck aria-hidden="true" />
                          Review answers
                        </Button>
                        <Button
                          variant={mistakes.length > 0 ? "outline" : "default"}
                          size="lg"
                          onClick={() => setView("practice")}
                          className="flex-auto px-3"
                        >
                          <Sparkles aria-hidden="true" />
                          Practice weak areas
                        </Button>
                      </div>
                      {mistakes.length === 0 ? (
                        <p className="-mt-2 text-caption text-muted-foreground">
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
              {canStartOver ? <StartOverPanel onConfirm={startOver} /> : null}
            </>
          ) : null}
        </div>
      </div>
      {rewatching ? (
        <BackToSummaryPill
          viewTitle={
            view === "overview" ? "Lecture summary" : VIEW_TITLES[view]
          }
          onBack={() => actions.backToSummary()}
          onClose={() => actions.closeSummary()}
        />
      ) : null}
    </>
  );
}
