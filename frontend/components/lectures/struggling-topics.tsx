import Link from "next/link";

import { CircleCheckIcon } from "lucide-react";

import { SectionCard } from "@/components/section-card";

import {
  NEEDS_ATTENTION_MIN_ANSWERS,
  NEEDS_ATTENTION_THRESHOLD,
} from "@/lib/accuracy";
import { formatPercent, pluralize } from "@/lib/format";
import type { TopicGroup } from "@/lib/topics";

const VISIBLE = 6;

/** "Introduction to Deep Learning (IN2346)" without the module code. */
function shortCourseName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "") || name;
}

/**
 * Accuracy on a short track with a tick at the 45 % line, so the distance to
 * "fine" is visible at a glance.
 */
export function ThresholdGauge({ accuracy }: { accuracy: number }) {
  return (
    <span
      aria-hidden
      className="relative block h-1.5 w-24 rounded-full bg-accuracy-weak/15"
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-accuracy-weak"
        style={{ width: `${Math.max(accuracy * 100, 4)}%` }}
      />
      <span
        className="absolute -top-1 -bottom-1 w-px bg-foreground/45"
        style={{ left: `${NEEDS_ATTENTION_THRESHOLD * 100}%` }}
      />
    </span>
  );
}

function TopicRow({ group }: { group: TopicGroup }) {
  return (
    <li className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-4 px-4 py-4 sm:px-5 @2xl/main:grid-cols-[3.75rem_minmax(0,1fr)_6rem]">
      <span className="flex flex-col">
        <span className="text-xl leading-7 font-semibold text-accuracy-weak-ink tabular-nums">
          {formatPercent(group.lowestAccuracy)}
        </span>
        <span className="text-xs text-muted-foreground">lowest</span>
      </span>
      <span className="flex min-w-0 flex-col gap-2">
        <span className="flex flex-col gap-0.5">
          <span className="text-[0.9375rem] leading-snug font-medium">
            {group.topic}
          </span>
          <span className="text-caption text-muted-foreground tabular-nums">
            {pluralize(group.questions.length, "question")} below{" "}
            {formatPercent(NEEDS_ATTENTION_THRESHOLD)},{" "}
            {pluralize(group.answers, "answer")}
          </span>
        </span>
        <span className="flex flex-wrap gap-1.5">
          {group.lectures.map(({ lecture, item }) => (
            <Link
              key={lecture.tum_stream_id}
              href={`/lectures/${lecture.tum_stream_id}#question-${item.question_id}`}
              className="inline-flex max-w-full items-baseline gap-1.5 rounded-md border bg-background px-2 py-1 text-caption transition-colors outline-none hover:border-primary/40 hover:bg-primary/5 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="truncate font-medium">{lecture.title}</span>
              <span className="truncate text-muted-foreground max-sm:hidden">
                {shortCourseName(lecture.course.name)}
              </span>
            </Link>
          ))}
        </span>
      </span>
      <span className="hidden pt-2.5 @2xl/main:block">
        <ThresholdGauge accuracy={group.lowestAccuracy} />
      </span>
    </li>
  );
}

/**
 * Topics whose questions fewer than 45 % of the students get right, across
 * every lecture and weakest first: the first thing a lecturer should look at.
 */
export function StrugglingTopics({
  groups,
  answeredLectures,
}: {
  groups: TopicGroup[];
  answeredLectures: number;
}) {
  const visible = groups.slice(0, VISIBLE);
  const hidden = groups.length - visible.length;

  return (
    <SectionCard
      id="struggling-topics"
      title="Where students struggle"
      description={`Topics with questions that fewer than ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} of students answer correctly, across all lectures. Open a lecture to see the questions.`}
    >
      {visible.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-5 text-sm text-muted-foreground sm:px-5">
          <CircleCheckIcon className="size-4 shrink-0" aria-hidden />
          {answeredLectures === 0
            ? `No student answers yet. Topics that fewer than ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} of students get right will show up here.`
            : `Every question with at least ${NEEDS_ATTENTION_MIN_ANSWERS} answers is at ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} or above. Nothing needs your attention right now.`}
        </p>
      ) : (
        <ol className="divide-y">
          {visible.map((group) => (
            <TopicRow key={group.key} group={group} />
          ))}
        </ol>
      )}
      {hidden > 0 && (
        <p className="border-t px-4 py-3 text-caption text-muted-foreground sm:px-5">
          {pluralize(hidden, "more topic")} below{" "}
          {formatPercent(NEEDS_ATTENTION_THRESHOLD)} in the lectures below.
        </p>
      )}
    </SectionCard>
  );
}
