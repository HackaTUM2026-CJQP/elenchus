import { CheckIcon, CircleCheckIcon } from "lucide-react";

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
import { cn } from "@/lib/utils";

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

/**
 * How the answers spread over the four options: the correct one in blue, the
 * wrong one most students picked in orange, the rest in grey. Shows at a
 * glance whether students guessed or share one misconception.
 */
function ChoiceBars({ question }: { question: QuestionWithStats }) {
  const counts = question.stats.choice_counts;
  const answered = counts.reduce((sum, count) => sum + count, 0);
  if (answered === 0) {
    return null;
  }
  const correct = question.correct_option_index;
  const trap = mostChosenWrong(counts, correct);
  const label = counts
    .map(
      (count, index) =>
        `${OPTION_LETTERS[index]} ${formatPercent(count / answered)}${index === correct ? " (correct)" : ""}`,
    )
    .join(", ");
  return (
    <span
      role="img"
      aria-label={`Answers: ${label}.`}
      className="flex flex-col gap-1"
    >
      {counts.map((count, index) => {
        const share = count / answered;
        return (
          <span
            key={index}
            aria-hidden
            className="grid grid-cols-[0.875rem_minmax(0,1fr)_2.25rem_0.875rem] items-center gap-x-2 text-xs"
          >
            <span
              className={cn(
                "text-muted-foreground",
                index === correct && "font-semibold text-foreground",
              )}
            >
              {OPTION_LETTERS[index]}
            </span>
            <span className="relative h-1.5 overflow-hidden rounded-full bg-muted">
              {count > 0 && (
                <span
                  className={cn(
                    "absolute inset-y-0 left-0 min-w-1.5 rounded-full",
                    index === correct
                      ? "bg-accuracy-solid"
                      : index === trap
                        ? "bg-accuracy-weak"
                        : "bg-muted-foreground/40",
                  )}
                  style={{ width: `${share * 100}%` }}
                />
              )}
            </span>
            <span className="text-right text-muted-foreground tabular-nums">
              {formatPercent(share)}
            </span>
            {index === correct ? (
              <CheckIcon className="size-3.5 text-muted-foreground" />
            ) : (
              <span />
            )}
          </span>
        );
      })}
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
      className="flex flex-col"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 border-b pb-3">
        <h2
          id="needs-attention-heading"
          className="text-[1.0625rem] font-semibold tracking-tight"
        >
          Below {formatPercent(NEEDS_ATTENTION_THRESHOLD)}
        </h2>
        <p className="text-caption text-muted-foreground">
          At least {NEEDS_ATTENTION_MIN_ANSWERS} answers. Revisit the topic in
          class, or check the question for ambiguity.
        </p>
      </div>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 py-5 text-sm text-muted-foreground">
          <CircleCheckIcon className="size-4" aria-hidden />
          Every answered question is at{" "}
          {formatPercent(NEEDS_ATTENTION_THRESHOLD)} or above.
        </p>
      ) : (
        <ul className="divide-y">
          {items.map((item) => {
            const question = byId.get(item.question_id);
            const answers = question ? answeredCount(question) : item.attempts;
            return (
              <li key={item.question_id}>
                <QuestionLink
                  questionId={item.question_id}
                  className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-4 gap-y-3 py-3.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:grid-cols-[4.5rem_minmax(0,1fr)_13rem] md:gap-x-8"
                >
                  <span className="text-xl font-semibold text-accuracy-weak-ink tabular-nums">
                    {formatPercent(item.accuracy)}
                  </span>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="line-clamp-2 text-[0.9375rem] leading-snug font-medium">
                      {item.question_text}
                    </span>
                    {question && <CommonMistake question={question} />}
                    <span className="text-caption text-muted-foreground">
                      At{" "}
                      <span className="tabular-nums">
                        {formatTimestamp(item.answer_timestamp_sec)}
                      </span>
                      , {humanizeTopic(item.topic_tag)}.{" "}
                      {pluralize(answers, question ? "answer" : "attempt")}.
                    </span>
                  </span>
                  {question && (
                    <span className="col-start-2 max-w-64 md:col-start-3 md:max-w-none md:pt-1">
                      <ChoiceBars question={question} />
                    </span>
                  )}
                </QuestionLink>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
