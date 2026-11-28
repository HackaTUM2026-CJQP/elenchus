"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { ACCURACY_BANDS, accuracyBand } from "@/lib/accuracy";
import { formatPercent, formatTimestamp, pluralize } from "@/lib/format";
import { openQuestion, useSelectedQuestionId } from "@/lib/question-selection";
import { cn } from "@/lib/utils";

export type ChartPoint = {
  id: string;
  /** Answer timestamp, seconds into the recording. */
  time: number;
  accuracy: number | null;
  answers: number;
  topic: string;
  text: string;
  active: boolean;
};

// 50 % is left out: its label would collide with the 45 % threshold.
const Y_TICKS = [0, 0.25, 0.75, 1];
const TICK_STEPS = [60, 120, 300, 600, 900, 1200, 1800, 3600, 7200];
const THRESHOLD = 0.45;

function timeTicks(start: number, end: number): number[] {
  const span = end - start;
  const step =
    TICK_STEPS.find((candidate) => span / candidate <= 6) ??
    TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: number[] = [];
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) {
    ticks.push(t);
  }
  return ticks;
}

/** Keeps a tooltip inside the chart near the left and right edges. */
function horizontalAlign(x: number) {
  if (x < 22) {
    return "-translate-x-4";
  }
  if (x > 78) {
    return "-translate-x-[calc(100%-1rem)]";
  }
  return "-translate-x-1/2";
}

function PointTooltip({
  point,
  x,
  top,
  below,
}: {
  point: ChartPoint;
  x: number;
  top: string;
  below: boolean;
}) {
  const band = accuracyBand(point.accuracy);
  return (
    <div
      role="presentation"
      className={cn(
        "pointer-events-none absolute z-20 w-64 max-w-[80vw] rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg",
        horizontalAlign(x),
        below ? "translate-y-4" : "-translate-y-[calc(100%+1rem)]",
      )}
      style={{ left: `${x}%`, top }}
    >
      <p className="flex items-baseline gap-2">
        {band ? (
          <>
            <span
              aria-hidden
              className={cn(
                "size-2.5 shrink-0 self-center rounded-full",
                ACCURACY_BANDS[band].fill,
              )}
            />
            <span className="text-base font-semibold tabular-nums">
              {formatPercent(point.accuracy)}
            </span>
            <span className="text-caption text-muted-foreground">
              correct of {pluralize(point.answers, "answer")}
            </span>
          </>
        ) : (
          <span className="text-caption font-medium">No answers yet</span>
        )}
      </p>
      <p className="mt-1 line-clamp-2 text-sm">{point.text}</p>
      <p className="mt-1 text-caption text-muted-foreground">
        At <span className="tabular-nums">{formatTimestamp(point.time)}</span>,{" "}
        {point.topic}
        {!point.active && ". Hidden from students"}
      </p>
    </div>
  );
}

/**
 * Accuracy per question over the lecture time. Dots are sized by the number
 * of answers; questions without answers sit in a separate lane below. Every
 * value is also in the question list, which acts as this chart's table view.
 */
export function StruggleChart({
  points,
  start,
  end,
}: {
  points: ChartPoint[];
  start: number;
  end: number;
}) {
  const selectedId = useSelectedQuestionId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const span = Math.max(60, end - start);
  const domainStart = start - span * 0.03;
  const domainEnd = end + span * 0.03;
  const x = (time: number) =>
    Math.min(
      100,
      Math.max(0, ((time - domainStart) / (domainEnd - domainStart)) * 100),
    );
  const ticks = timeTicks(domainStart, domainEnd).filter((tick) => {
    const position = x(tick);
    return position > 3 && position < 97;
  });

  const ordered = [...points].sort((a, b) => a.time - b.time);
  const answered = ordered.filter((point) => point.accuracy !== null);
  const unanswered = ordered.filter((point) => point.accuracy === null);
  const maxAnswers = Math.max(1, ...answered.map((point) => point.answers));
  const radius = (answers: number) =>
    4 + 4 * Math.sqrt(Math.min(1, answers / maxAnswers));

  // Rug ticks of unanswered questions at (nearly) the same moment are spread
  // a few pixels apart so each stays visible and hoverable.
  const laneShift = new Map<string, number>();
  const clusters: ChartPoint[][] = [];
  for (const point of unanswered) {
    const cluster = clusters.at(-1);
    const last = cluster?.at(-1);
    if (cluster && last && x(point.time) - x(last.time) < 0.8) {
      cluster.push(point);
    } else {
      clusters.push([point]);
    }
  }
  for (const cluster of clusters) {
    cluster.forEach((point, index) => {
      laneShift.set(point.id, (index - (cluster.length - 1) / 2) * 6);
    });
  }

  const active = ordered.find((point) => point.id === activeId) ?? null;

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = ordered.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? Math.min(last, index + 1)
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? Math.max(0, index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) {
      return;
    }
    event.preventDefault();
    setFocusIndex(next);
    buttons.current[next]?.focus();
  }

  function pointButton(
    point: ChartPoint,
    top: string,
    dot: React.ReactNode,
    {
      hitArea = "size-7",
      shift = 0,
    }: { hitArea?: string; shift?: number } = {},
  ) {
    const index = ordered.indexOf(point);
    const band = accuracyBand(point.accuracy);
    const label =
      band === null
        ? `${formatTimestamp(point.time)}, ${point.topic}: no answers yet.`
        : `${formatTimestamp(point.time)}, ${point.topic}: ${formatPercent(point.accuracy)} correct of ${pluralize(point.answers, "answer")}.`;
    return (
      <button
        key={point.id}
        ref={(element) => {
          buttons.current[index] = element;
        }}
        type="button"
        tabIndex={index === focusIndex ? 0 : -1}
        aria-label={`${label}${point.active ? "" : " Hidden."} Open question.`}
        data-selected={point.id === selectedId ? "" : undefined}
        className={cn(
          "group/point absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          hitArea,
        )}
        style={{ left: `calc(${x(point.time)}% + ${shift}px)`, top }}
        onClick={() => openQuestion(point.id)}
        onFocus={() => {
          setFocusIndex(index);
          setActiveId(point.id);
        }}
        onBlur={() => setActiveId(null)}
        onMouseEnter={() => setActiveId(point.id)}
        onMouseLeave={() => setActiveId(null)}
        onKeyDown={(event) => onKeyDown(event, index)}
      >
        {dot}
      </button>
    );
  }

  if (ordered.length === 0) {
    return null;
  }

  return (
    <div
      role="group"
      aria-label="Accuracy per question over the lecture. Use the arrow keys to move between questions."
      className="flex flex-col"
    >
      <div className="relative ml-10 h-52 sm:h-60">
        {/* Weak zone and grid */}
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 bg-status-critical/[0.06]"
          style={{ height: `${THRESHOLD * 100}%` }}
        />
        {Y_TICKS.map((tick) => (
          <div
            key={tick}
            aria-hidden
            className={cn(
              "absolute inset-x-0 h-px",
              tick === 0 ? "bg-border" : "bg-chart-grid",
            )}
            style={{ top: `${(1 - tick) * 100}%` }}
          >
            <span className="absolute top-0 right-full mr-2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums">
              {formatPercent(tick)}
            </span>
          </div>
        ))}
        <div
          aria-hidden
          className="absolute inset-x-0 border-t border-dashed border-status-critical"
          style={{ top: `${(1 - THRESHOLD) * 100}%` }}
        >
          <span className="absolute top-0 right-full mr-2 -translate-y-1/2 text-xs font-semibold text-foreground tabular-nums">
            {formatPercent(THRESHOLD)}
          </span>
        </div>

        {answered.length === 0 && (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground">
            No answers yet. Accuracy per question appears here once students
            answer with the extension.
          </p>
        )}

        {answered.map((point) => {
          const band = accuracyBand(point.accuracy);
          const size = radius(point.answers) * 2;
          return pointButton(
            point,
            `${(1 - (point.accuracy ?? 0)) * 100}%`,
            <span
              aria-hidden
              className={cn(
                "rounded-full ring-2 ring-card transition-transform group-hover/point:scale-125 group-focus-visible/point:scale-125 group-data-selected/point:outline-2 group-data-selected/point:outline-offset-2 group-data-selected/point:outline-foreground",
                band && ACCURACY_BANDS[band].fill,
                !point.active && "opacity-40",
              )}
              style={{ width: size, height: size }}
            />,
          );
        })}

        {active && active.accuracy !== null && (
          <PointTooltip
            point={active}
            x={x(active.time)}
            top={`${(1 - active.accuracy) * 100}%`}
            below={active.accuracy > 0.72}
          />
        )}
      </div>

      <div aria-hidden className="relative mt-2 ml-10 h-5">
        {ticks.map((tick, index) => (
          <span
            key={tick}
            className={cn(
              "absolute top-0 -translate-x-1/2 text-xs text-muted-foreground tabular-nums",
              ticks.length > 4 && index % 2 === 1 && "max-sm:hidden",
            )}
            style={{ left: `${x(tick)}%` }}
          >
            {formatTimestamp(tick)}
          </span>
        ))}
      </div>

      {unanswered.length > 0 && (
        <div className="mt-3 ml-10 flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">
            {pluralize(unanswered.length, "question")} without answers yet
          </p>
          <div className="relative h-8 rounded-md bg-muted/60">
            {unanswered.map((point) =>
              pointButton(
                point,
                "50%",
                <span
                  aria-hidden
                  className={cn(
                    "h-4 w-[3px] rounded-full bg-muted-foreground/70 transition-transform group-hover/point:scale-y-150 group-hover/point:bg-foreground group-focus-visible/point:bg-foreground group-data-selected/point:bg-primary",
                    !point.active && "opacity-40",
                  )}
                />,
                { hitArea: "h-8 w-2.5", shift: laneShift.get(point.id) ?? 0 },
              ),
            )}
            {active && active.accuracy === null && (
              <PointTooltip
                point={active}
                x={x(active.time)}
                top="50%"
                below={false}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
