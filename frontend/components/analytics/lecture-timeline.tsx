"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { Tooltip } from "@base-ui/react/tooltip";

import { AccuracyLegend } from "@/components/accuracy";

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
/** Intervals narrower than this (percent of the lecture) are widened to it. */
const MIN_WIDTH = 0.8;
/** Never narrower than this many px, so a short passage stays hoverable. */
const MIN_WIDTH_PX = 8;
/** Overlapping intervals stack upward; more than this share the top row. */
const MAX_LANES = 4;
/** Geometry in px. Row 0 lies on the axis, each further row above it; the
 * bars themselves are 7 px high. */
const LANE_STEP = 12;
/** The hit area around a bar. */
const HIT_HEIGHT = 18;
const TOP_PADDING = 4;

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

/** Row per interval: the lowest row where it doesn't overlap another one
 * (row 0 lies on the axis). */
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

function triggerId(id: string) {
  return `timeline-${id}`;
}

function ItemDetails({ item }: { item: TimelineItem }) {
  const band = accuracyBand(item.accuracy);
  return (
    <>
      <p className="flex items-center gap-2 text-caption">
        <span
          aria-hidden
          className={cn(
            "size-3 shrink-0",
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
        , answered at{" "}
        <span className="tabular-nums">{formatTimestamp(item.time)}</span>,{" "}
        {item.topic}
        {!item.active && ". Hidden from students"}
      </p>
    </>
  );
}

/**
 * The lecture as a timeline: each question is an interval right on the axis
 * over the part of the lecture it asks about, in the color of its accuracy.
 * Overlapping intervals stack upward. Hovering or focusing one shows what the
 * color means and the numbers behind it in a Base UI tooltip anchored to the
 * interval; selecting it opens the question in the list below, which also
 * has every value.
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
  const axisY = TOP_PADDING + HIT_HEIGHT / 2 + (laneCount - 1) * LANE_STEP;
  const laneY = (lane: number) => axisY - lane * LANE_STEP;
  const height = axisY + HIT_HEIGHT / 2 + 4;
  const active = ordered.find((item) => item.id === activeId) ?? null;

  // Keep the last interval's details while the tooltip fades out.
  const [shownId, setShownId] = useState<string | null>(null);
  if (activeId !== null && activeId !== shownId) {
    setShownId(activeId);
  }
  const shown = ordered.find((item) => item.id === shownId) ?? null;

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
    <div className="flex flex-col gap-3">
      <Tooltip.Root
        open={active !== null}
        triggerId={active ? triggerId(active.id) : null}
        onOpenChange={(open) => {
          if (!open) {
            setActiveId(null);
          }
        }}
        disableHoverablePopup
      >
        <div
          role="group"
          aria-label="Questions along the lecture. Use the arrow keys to move between them."
          className="flex flex-col gap-2"
        >
          <div className="relative mx-1.5" style={{ height }}>
            {/* The axis and its ticks. */}
            <span
              aria-hidden
              className="absolute inset-x-0 h-0.5 -translate-y-1/2 rounded-full bg-border"
              style={{ top: axisY }}
            />
            {ticks.map((tick) => (
              <span
                key={tick}
                aria-hidden
                className="absolute h-2 w-px -translate-x-1/2 bg-muted-foreground/40"
                style={{ left: `${x(tick)}%`, top: axisY + 3 }}
              />
            ))}

            {ordered.map((item, index) => {
              const band = accuracyBand(item.accuracy);
              const fill = band ? ACCURACY_BANDS[band].fill : null;
              const left = x(item.start);
              const width = Math.max(x(item.end) - left, MIN_WIDTH);
              const isActive = active?.id === item.id;
              const dimmed = active !== null && !isActive;
              const label =
                band === null
                  ? `${formatTimestamp(item.start)} to ${formatTimestamp(item.end)}, ${item.topic}: no answers yet.`
                  : `${formatTimestamp(item.start)} to ${formatTimestamp(item.end)}, ${item.topic}: ${formatPercent(item.accuracy)} correct of ${pluralize(item.answers, "answer")}, ${ACCURACY_BANDS[band].label.toLowerCase()}.`;
              return (
                <Tooltip.Trigger
                  key={item.id}
                  id={triggerId(item.id)}
                  ref={(element: HTMLButtonElement | null) => {
                    buttons.current[index] = element;
                  }}
                  type="button"
                  tabIndex={index === focusIndex ? 0 : -1}
                  aria-label={`${label}${item.active ? "" : " Hidden."} Open question.`}
                  data-selected={item.id === selectedId ? "" : undefined}
                  className={cn(
                    "group/item absolute z-10 -translate-y-1/2 transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dimmed && "opacity-35",
                    !item.active && !dimmed && "opacity-45",
                  )}
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    minWidth: MIN_WIDTH_PX,
                    top: laneY(lanes.get(item.id) ?? 0),
                    height: HIT_HEIGHT,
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
                >
                  {/* The part of the lecture the question asks about. */}
                  <span
                    aria-hidden
                    className={cn(
                      "absolute inset-x-px top-1/2 h-[7px] -translate-y-1/2 transition-[height] group-hover/item:h-[9px] group-focus-visible/item:h-[9px] group-data-selected/item:outline-2 group-data-selected/item:outline-offset-2 group-data-selected/item:outline-foreground",
                      fill ??
                        "border border-dashed border-muted-foreground/70 bg-background",
                      isActive && "h-[9px]",
                    )}
                  />
                </Tooltip.Trigger>
              );
            })}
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
                  // Too close to the end label, which would overlap it.
                  index !== 0 &&
                    index !== all.length - 1 &&
                    x(tick) > 90 &&
                    "hidden",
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

        <Tooltip.Portal>
          <Tooltip.Positioner
            side="top"
            sideOffset={8}
            collisionPadding={12}
            className="isolate z-50"
          >
            <Tooltip.Popup className="w-72 max-w-[85vw] origin-(--transform-origin) rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg transition-[opacity,transform] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none">
              {shown && <ItemDetails item={shown} />}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>

      <AccuracyLegend />
    </div>
  );
}
