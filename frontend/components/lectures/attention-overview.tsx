import Link from "next/link";

import { ChevronRightIcon } from "lucide-react";

import type { LectureSummary, NeedsAttentionItem } from "@/lib/api-client";
import { formatPercent, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The "needs attention" threshold used by the backend (accuracy < 45 %). */
const THRESHOLD = 0.45;
const VISIBLE = 5;

export type AttentionEntry = {
  lecture: LectureSummary;
  item: NeedsAttentionItem;
};

/**
 * Accuracy on a short track with a tick at the 45 % line, so the distance to
 * "fine" is visible at a glance.
 */
function ThresholdGauge({ accuracy }: { accuracy: number }) {
  return (
    <span
      aria-hidden
      className="relative block h-1.5 w-20 rounded-full bg-muted"
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-accuracy-weak"
        style={{ width: `${Math.max(accuracy * 100, 4)}%` }}
      />
      <span
        className="absolute -top-1 -bottom-1 w-px bg-foreground/40"
        style={{ left: `${THRESHOLD * 100}%` }}
      />
    </span>
  );
}

function AttentionRow({ lecture, item }: AttentionEntry) {
  const href = `/lectures/${lecture.tum_stream_id}#question-${item.question_id}`;
  return (
    <li className="group/row relative grid grid-cols-[4.5rem_minmax(0,1fr)_1rem] items-center gap-x-4 gap-y-1 py-3.5 sm:grid-cols-[4.5rem_6rem_minmax(0,1fr)_1rem]">
      <span className="text-xl font-semibold text-accuracy-weak-ink tabular-nums">
        {formatPercent(item.accuracy)}
      </span>
      <span className="hidden sm:block">
        <ThresholdGauge accuracy={item.accuracy} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <Link
          href={href}
          className="line-clamp-2 text-[0.9375rem] leading-snug font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {item.question_text}
        </Link>
        <span className="text-caption text-muted-foreground">
          At{" "}
          <span className="tabular-nums">
            {formatTimestamp(item.answer_timestamp_sec)}
          </span>{" "}
          in {lecture.title}, {lecture.course.name}. {item.attempts} answers.
          {!lecture.course.allowed_for_processing && (
            <span className="font-medium text-foreground/80">
              {" "}
              Quizzes are off for this course.
            </span>
          )}
        </span>
      </span>
      <ChevronRightIcon
        aria-hidden
        className="size-4 text-muted-foreground transition-transform group-hover/row:translate-x-0.5"
      />
    </li>
  );
}

/**
 * Questions below 45 % across every lecture, worst first: the first thing a
 * lecturer should look at.
 */
export function AttentionOverview({
  entries,
  answeredLectures,
}: {
  entries: AttentionEntry[];
  answeredLectures: number;
}) {
  const sorted = [...entries].sort((a, b) => a.item.accuracy - b.item.accuracy);
  const visible = sorted.slice(0, VISIBLE);
  const hidden = sorted.length - visible.length;

  return (
    <section aria-labelledby="attention-heading" className="flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b pb-3">
        <h2
          id="attention-heading"
          className="text-[1.0625rem] font-semibold tracking-tight"
        >
          Where students struggle
        </h2>
        <p className="text-caption text-muted-foreground">
          Questions answered correctly by fewer than 45 % of students, worst
          first
        </p>
      </div>
      {visible.length === 0 ? (
        <p className="py-5 text-sm text-muted-foreground">
          {answeredLectures === 0
            ? "No student answers yet. Questions that fewer than 45 % of students get right will show up here."
            : "Every question with at least 3 answers is above 45 %. Nothing needs your attention right now."}
        </p>
      ) : (
        <ol className={cn("divide-y")}>
          {visible.map((entry) => (
            <AttentionRow key={entry.item.question_id} {...entry} />
          ))}
        </ol>
      )}
      {hidden > 0 && (
        <p className="border-t pt-3 text-caption text-muted-foreground">
          {hidden} more below 45 % in the lectures below.
        </p>
      )}
    </section>
  );
}
