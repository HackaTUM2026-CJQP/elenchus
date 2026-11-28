import { CircleCheckIcon } from "lucide-react";

import { QuestionLink } from "@/components/questions/question-link";
import { SectionCard } from "@/components/section-card";

import {
  answeredCount,
  mostChosenWrong,
  NEEDS_ATTENTION_MIN_ANSWERS,
  NEEDS_ATTENTION_THRESHOLD,
} from "@/lib/accuracy";
import type { QuestionWithStats } from "@/lib/api-client";
import {
  formatPercent,
  formatTimestamp,
  OPTION_LETTERS,
  pluralize,
} from "@/lib/format";
import type { TopicGroup } from "@/lib/topics";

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
 * Topics with questions that fewer than 45 % of the students answer
 * correctly, weakest first, each with its questions: what to pick up again at
 * the start of the next lecture.
 */
export function NeedsAttention({
  groups,
  questions,
}: {
  groups: TopicGroup[];
  questions: QuestionWithStats[];
}) {
  const byId = new Map(questions.map((question) => [question.id, question]));

  return (
    <SectionCard
      id="revisit"
      title="Revisit in the next lecture"
      description={`Topics with questions that fewer than ${formatPercent(NEEDS_ATTENTION_THRESHOLD)} of students answered correctly (at least ${NEEDS_ATTENTION_MIN_ANSWERS} answers). Pick them up again in class, or check the question for ambiguity.`}
    >
      {groups.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-5 text-sm text-muted-foreground sm:px-5">
          <CircleCheckIcon className="size-4 shrink-0" aria-hidden />
          Nothing to revisit: every answered question is at{" "}
          {formatPercent(NEEDS_ATTENTION_THRESHOLD)} or above.
        </p>
      ) : (
        <ol className="divide-y">
          {groups.map((group) => (
            <li
              key={group.key}
              className="flex flex-col gap-3 px-4 py-4 sm:px-5 @3xl/main:grid @3xl/main:grid-cols-[14rem_minmax(0,1fr)] @3xl/main:gap-x-6"
            >
              <div className="flex flex-col gap-0.5">
                <h3 className="text-[0.9375rem] leading-snug font-semibold">
                  {group.topic}
                </h3>
                <p className="text-caption text-muted-foreground tabular-nums">
                  {pluralize(group.questions.length, "question")},{" "}
                  {pluralize(group.answers, "answer")}
                </p>
              </div>
              <ul className="flex flex-col gap-1">
                {group.questions.map(({ item }) => {
                  const question = byId.get(item.question_id);
                  return (
                    <li key={item.question_id}>
                      <QuestionLink
                        questionId={item.question_id}
                        className="-mx-2 grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-3 rounded-lg px-2 py-2 transition-colors outline-none hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="text-lg leading-6 font-semibold text-accuracy-weak-ink tabular-nums">
                          {formatPercent(item.accuracy)}
                        </span>
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="line-clamp-2 text-sm leading-snug font-medium">
                            {item.question_text}
                          </span>
                          {question && <CommonMistake question={question} />}
                          <span className="text-caption text-muted-foreground">
                            At{" "}
                            <span className="tabular-nums">
                              {formatTimestamp(item.answer_timestamp_sec)}
                            </span>
                            ,{" "}
                            {pluralize(
                              question
                                ? answeredCount(question)
                                : item.attempts,
                              question ? "answer" : "attempt",
                            )}
                          </span>
                        </span>
                      </QuestionLink>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}
