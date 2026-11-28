import { TriangleAlertIcon } from "lucide-react";

import { NEEDS_ATTENTION_THRESHOLD } from "@/lib/accuracy";
import type { NeedsAttentionItem } from "@/lib/api-client";
import {
  formatPercent,
  formatTimestamp,
  pluralize,
  tumLiveUrl,
} from "@/lib/format";

/** Active questions that fewer than 45 % of the students answer correctly. */
export function NeedsAttention({
  items,
  courseSlug,
  tumStreamId,
}: {
  items: NeedsAttentionItem[];
  courseSlug: string;
  tumStreamId: number;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section
      aria-labelledby="needs-attention-heading"
      className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4"
    >
      <div className="flex items-start gap-2">
        <TriangleAlertIcon
          className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
          aria-hidden
        />
        <div className="flex flex-col gap-0.5">
          <h2 id="needs-attention-heading" className="font-medium">
            Topics Needing Attention
          </h2>
          <p className="text-sm text-muted-foreground">
            Less than {formatPercent(NEEDS_ATTENTION_THRESHOLD)} of the students
            answer these questions correctly. Consider revisiting the topics in
            the next lecture or checking the question for ambiguity.
          </p>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li
            key={item.question_id}
            className="flex flex-col gap-2 rounded-lg bg-background/80 p-3 sm:flex-row sm:items-center sm:gap-3"
          >
            <span className="w-14 shrink-0 text-lg font-semibold text-destructive tabular-nums">
              {formatPercent(item.accuracy)}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {item.topic_tag}
              </span>
              <a
                href={`#question-${item.question_id}`}
                className="truncate text-sm hover:underline hover:underline-offset-4"
              >
                {item.question_text}
              </a>
            </div>
            <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
              <span>{pluralize(item.attempts, "attempt")}</span>
              <a
                href={tumLiveUrl(
                  courseSlug,
                  tumStreamId,
                  item.answer_timestamp_sec,
                )}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-foreground tabular-nums hover:bg-muted"
                aria-label={`Rewatch at ${formatTimestamp(item.answer_timestamp_sec)} on TUM Live (opens in a new tab)`}
              >
                {formatTimestamp(item.answer_timestamp_sec)}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
