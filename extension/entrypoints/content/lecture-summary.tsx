/**
 * The lecture summary card: the total score and one line per quiz block.
 * It opens at the end of the recording and from the popup's "Open Lecture
 * Summary" (`LectureController.openSummary`).
 */
import { useEffect, useId, useRef, type KeyboardEvent } from "react";

import { cn } from "cn";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { formatClock, formatPercent, pluralize } from "@/lib/format";
import {
  computeBlockScores,
  computeLectureScore,
  type LectureSession,
} from "@/lib/session-store";

import { isPlainKey, trapTab } from "./dialog-keys";
import type { ContentActions, UiLecture } from "./store";

export function LectureSummary({
  lecture,
  session,
  focusKey,
  actions,
}: {
  lecture: UiLecture;
  session: LectureSession | null;
  focusKey: number;
  actions: ContentActions;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const score = session ? computeLectureScore(session) : null;
  const blocks = session
    ? computeBlockScores(session).filter((entry) => entry.asked > 0)
    : [];

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [focusKey]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (trapTab(event, dialogRef.current)) {
      return;
    }
    if (isPlainKey(event) && event.key === "Escape") {
      event.preventDefault();
      actions.closeSummary();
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
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Lecture summary
            </p>
            <h2
              id={titleId}
              className="truncate text-lg font-semibold @md:text-xl"
            >
              {lecture.title ?? `Lecture ${lecture.tumStreamId}`}
            </h2>
          </div>
          <Button
            ref={closeRef}
            variant="ghost"
            size="icon-sm"
            aria-label="Close the lecture summary"
            onClick={() => actions.closeSummary()}
            className="focus-visible:ring-ring/60"
          >
            <X aria-hidden="true" />
          </Button>
        </div>

        {score && score.asked > 0 ? (
          <>
            <p className="text-2xl font-semibold tabular-nums">
              {score.correct} of {score.answered} correct
              {score.accuracy !== null ? (
                <span className="text-muted-foreground">
                  {" "}
                  · {formatPercent(score.accuracy)}
                </span>
              ) : null}
            </p>
            {score.skipped > 0 ? (
              <p className="-mt-3 text-sm text-muted-foreground">
                {pluralize(score.skipped, "question")} skipped
              </p>
            ) : null}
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
                      onClick={() => {
                        actions.seekToRecording(entry.block.triggerTimeSec);
                        actions.closeSummary();
                      }}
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
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No quiz answered on this lecture yet. Quizzes appear at natural
            breaks while you watch.
          </p>
        )}
      </div>
    </div>
  );
}
