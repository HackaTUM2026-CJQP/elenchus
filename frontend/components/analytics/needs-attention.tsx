import { CircleCheckIcon } from "lucide-react";

import { AccuracyDot } from "@/components/accuracy";
import { QuestionLink } from "@/components/questions/question-link";

import {
  answeredCount,
  mostChosenWrong,
  NEEDS_ATTENTION_MIN_ANSWERS,
  NEEDS_ATTENTION_THRESHOLD,
} from "@/lib/accuracy";
import type { NeedsAttentionItem, QuestionWithStats } from "@/lib/api-client";
import {
  formatPercent,
  formatTimestamp,
  humanizeTopic,
  OPTION_LETTERS,
  pluralize,
} from "@/lib/format";

/** The wrong answer that pulled most students away, as a short hint. */
function CommonMistake({ question }: { question: QuestionWithStats }) {
  const counts = question.stats.choice_counts;
  const index = mostChosenWrong(counts, question.correct_option_index);
  const answered = counts.reduce((sum, count) => sum + count, 0);
  if (index === null || answered === 0) {
    return null;
  }
  return (
    <span className="line-clamp-2 text-caption text-muted-foreground">
      <span className="font-medium text-foreground">
        {formatPercent(counts[index] / answered)} chose {OPTION_LETTERS[index]}:
      </span>{" "}
      {question.options[index]}
    </span>
  );
}

/** Active questions that fewer than 45 % of the students answer correctly. */
export function NeedsAttention({
  items,
  questions,
}: {
  items: NeedsAttentionItem[];
  questions: QuestionWithStats[];
}) {
  const byId = new Map(questions.map((question) => [question.id, question]));

  return (
    <section
      aria-labelledby="needs-attention-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs sm:p-6 dark:shadow-none"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="needs-attention-heading"
          className="flex items-center gap-2 text-base font-semibold tracking-tight"
        >
          Needs attention
          {items.length > 0 && (
            <span className="rounded-full bg-status-critical/15 px-2 text-xs leading-5 font-semibold text-foreground tabular-nums">
              {items.length}
            </span>
          )}
        </h2>
        <p className="text-caption text-muted-foreground">
          Under {formatPercent(NEEDS_ATTENTION_THRESHOLD)} correct with at least{" "}
          {NEEDS_ATTENTION_MIN_ANSWERS} answers. Revisit the topic or check the
          question for ambiguity.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg bg-muted/60 px-4 py-8 text-center">
          <CircleCheckIcon
            className="size-5 text-muted-foreground"
            aria-hidden
          />
          <p className="text-sm text-muted-foreground">
            No question is below the threshold right now.
          </p>
        </div>
      ) : (
        <ul className="-mx-2 flex flex-col gap-1">
          {items.map((item) => {
            const question = byId.get(item.question_id);
            const answers = question ? answeredCount(question) : item.attempts;
            return (
              <li key={item.question_id}>
                <QuestionLink
                  questionId={item.question_id}
                  className="flex gap-3 rounded-lg p-2 transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex w-12 shrink-0 items-center gap-1.5 self-start pt-px">
                    <AccuracyDot fraction={item.accuracy} />
                    <span className="text-sm font-semibold tabular-nums">
                      {formatPercent(item.accuracy)}
                    </span>
                  </span>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="line-clamp-2 text-sm font-medium">
                      {item.question_text}
                    </span>
                    {question && <CommonMistake question={question} />}
                    <span className="text-caption text-muted-foreground">
                      <span className="tabular-nums">
                        {formatTimestamp(item.answer_timestamp_sec)}
                      </span>{" "}
                      · {humanizeTopic(item.topic_tag)} ·{" "}
                      {pluralize(answers, question ? "answer" : "attempt")}
                    </span>
                  </span>
                </QuestionLink>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
