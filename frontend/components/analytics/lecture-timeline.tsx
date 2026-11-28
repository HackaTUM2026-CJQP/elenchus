"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { ACCURACY_BANDS, accuracyBand } from "@/lib/accuracy";
import { formatPercent, formatTimestamp, pluralize } from "@/lib/format";
import { openQuestion, useSelectedQuestionId } from "@/lib/question-selection";
import { cn } from "@/lib/utils";

export type TimelineItem = {
  id: string;
  /** The part of the lecture the question asks about, seconds into the
   * recording. */
  start: number;
  end: number;
  /** Where the lecture gives the answer. */
  time: number;
  accuracy: number | null;
  answers: number;
  topic: string;
  text: string;
  active: boolean;
};

const TICK_STEPS = [60, 120, 300, 600, 900, 1200, 1800, 3600, 7200];
/** Blocks narrower than this (percent of the lecture) are widened to it. */
const MIN_WIDTH = 1.2;
/** Overlapping blocks go on separate rows; more than this share the last. */
const MAX_LANES = 3;
const LANE_HEIGHT = 28;
const LANE_GAP = 6;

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

/** Keeps the tooltip inside the timeline near the left and right edges. */
function horizontalAlign(x: number) {
  if (x < 18) {
    return "-translate-x-3";
  }
  if (x > 82) {
    return "-translate-x-[calc(100%-0.75rem)]";
  }
  return "-translate-x-1/2";
}

/** Row per block: the first row where it doesn't overlap the previous one. */
function assignLanes(
  items: TimelineItem[],
  x: (time: number) => number,
): Map<string, number> {
  const lanes = new Map<string, number>();
  const laneEnds: number[] = [];
  for (const item of items) {
    const left = x(item.start);
    const right = Math.max(x(item.end), left + MIN_WIDTH);
    let lane = laneEnds.findIndex((end) => end <= left);
    if (lane === -1) {
      lane =
        laneEnds.length < MAX_LANES
          ? laneEnds.length
          : laneEnds.indexOf(Math.min(...laneEnds));
    }
    laneEnds[lane] = Math.max(laneEnds[lane] ?? 0, right);
    lanes.set(item.id, lane);
  }
  return lanes;
}

function ItemTooltip({
  item,
  x,
  top,
}: {
  item: TimelineItem;
  x: number;
  top: number;
}) {
  const band = accuracyBand(item.accuracy);
  return (
    <div
      role="presentation"
      className={cn(
        "pointer-events-none absolute z-30 w-72 max-w-[85vw] -translate-y-[calc(100%+0.5rem)] rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg",
        horizontalAlign(x),
      )}
      style={{ left: `${x}%`, top }}
    >
      <p className="flex items-center gap-2 text-caption">
        <span
          aria-hidden
          className={cn(
            "size-3 shrink-0 rounded-[3px]",
            band
              ? ACCURACY_BANDS[band].fill
              : "border border-dashed border-muted-foreground/70",
          )}
        />
        <span className="font-medium">
          {band ? ACCURACY_BANDS[band].label : "No answers yet"}
        </span>
        {band && (
          <span className="text-muted-foreground">
            {ACCURACY_BANDS[band].range.toLowerCase()}
          </span>
        )}
      </p>
      {band && (
        <p className="mt-1.5 flex items-baseline gap-1.5">
          <span className="text-lg leading-none font-semibold tabular-nums">
            {formatPercent(item.accuracy)}
          </span>
          <span className="text-caption text-muted-foreground">
            correct of {pluralize(item.answers, "answer")}
          </span>
        </p>
      )}
      <p className="mt-1.5 line-clamp-2 text-sm">{item.text}</p>
      <p className="mt-1 text-caption text-muted-foreground">
        <span className="tabular-nums">
          {formatTimestamp(item.start)}–{formatTimestamp(item.end)}
        </span>
        , {item.topic}
        {!item.active && ". Hidden from students"}
      </p>
    </div>
  );
}

/**
 * The lecture as a timeline: one block per question over the part of the
 * lecture it asks about, in the color of its accuracy. Hovering or focusing a
 * block shows what the color means and the numbers behind it; selecting it
 * opens the question in the list below, which also has every value.
 */
export function LectureTimeline({
  items,
  start,
  end,
}: {
  items: TimelineItem[];
  start: number;
  end: number;
}) {
  const selectedId = useSelectedQuestionId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const span = Math.max(60, end - start);
  const x = (time: number) =>
    Math.min(100, Math.max(0, ((time - start) / span) * 100));
  const ticks = timeTicks(start, start + span).filter((tick) => {
    const position = x(tick);
    return position > 4 && position < 96;
  });

  const ordered = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const lanes = assignLanes(ordered, x);
  const laneCount = Math.max(1, ...[...lanes.values()].map((lane) => lane + 1));
  const height = laneCount * LANE_HEIGHT + (laneCount - 1) * LANE_GAP;
  const active = ordered.find((item) => item.id === activeId) ?? null;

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

  if (ordered.length === 0) {
    return null;
  }

  return (
    <div
      role="group"
      aria-label="Questions along the lecture. Use the arrow keys to move between them."
      className="flex flex-col gap-2"
    >
      <div
        className="relative rounded-lg bg-muted/60 p-1.5"
        style={{ height: height + 12 }}
      >
        <div className="relative h-full">
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden
              className="absolute inset-y-0 w-px bg-chart-grid"
              style={{ left: `${x(tick)}%` }}
            />
          ))}
          {ordered.map((item, index) => {
            const band = accuracyBand(item.accuracy);
            const left = x(item.start);
            const width = Math.max(x(item.end) - left, MIN_WIDTH);
            const lane = lanes.get(item.id) ?? 0;
            const label =
              band === null
                ? `${formatTimestamp(item.start)} to ${formatTimestamp(item.end)}, ${item.topic}: no answers yet.`
                : `${formatTimestamp(item.start)} to ${formatTimestamp(item.end)}, ${item.topic}: ${formatPercent(item.accuracy)} correct of ${pluralize(item.answers, "answer")}, ${ACCURACY_BANDS[band].label.toLowerCase()}.`;
            return (
              <button
                key={item.id}
                ref={(element) => {
                  buttons.current[index] = element;
                }}
                type="button"
                tabIndex={index === focusIndex ? 0 : -1}
                aria-label={`${label}${item.active ? "" : " Hidden."} Open question.`}
                data-selected={item.id === selectedId ? "" : undefined}
                className={cn(
                  "absolute rounded-[5px] transition-[filter,box-shadow] outline-none hover:z-10 hover:brightness-110 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card data-selected:z-10 data-selected:ring-2 data-selected:ring-foreground",
                  band
                    ? ACCURACY_BANDS[band].fill
                    : "border border-dashed border-muted-foreground/60 bg-card",
                  !item.active && "opacity-40",
                )}
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  top: lane * (LANE_HEIGHT + LANE_GAP),
                  height: LANE_HEIGHT,
                }}
                onClick={() => openQuestion(item.id)}
                onFocus={() => {
                  setFocusIndex(index);
                  setActiveId(item.id);
                }}
                onBlur={() => setActiveId(null)}
                onMouseEnter={() => setActiveId(item.id)}
                onMouseLeave={() => setActiveId(null)}
                onKeyDown={(event) => onKeyDown(event, index)}
              />
            );
          })}
          {active && (
            <ItemTooltip
              item={active}
              x={x((active.start + active.end) / 2)}
              top={(lanes.get(active.id) ?? 0) * (LANE_HEIGHT + LANE_GAP)}
            />
          )}
        </div>
      </div>

      <div aria-hidden className="relative mx-1.5 h-4">
        {[start, ...ticks, start + span].map((tick, index, all) => (
          <span
            key={`${tick}-${index}`}
            className={cn(
              "absolute top-0 text-xs text-muted-foreground tabular-nums",
              index === 0
                ? "left-0"
                : index === all.length - 1
                  ? "right-0"
                  : "-translate-x-1/2",
              index !== 0 &&
                index !== all.length - 1 &&
                ((all.length > 5 && index % 2 === 1) || x(tick) > 85) &&
                "max-sm:hidden",
            )}
            style={
              index === 0 || index === all.length - 1
                ? undefined
                : { left: `${x(tick)}%` }
            }
          >
            {formatTimestamp(tick)}
          </span>
        ))}
      </div>
    </div>
  );
}
