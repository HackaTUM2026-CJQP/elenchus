"use client";

import {
  startTransition,
  useDeferredValue,
  useOptimistic,
  useState,
} from "react";

import {
  ListChecksIcon,
  Loader2Icon,
  PlayIcon,
  SearchIcon,
  SearchXIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { toast } from "sonner";

import { AccuracyMeter } from "@/components/accuracy";
import { QuestionDetails } from "@/components/questions/question-details";
import { QuestionLink } from "@/components/questions/question-link";
import {
  QuestionSource,
  QuestionStatusBadges,
  type QuestionFlags,
} from "@/components/questions/question-status-badges";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { answeredCount, needsAttention } from "@/lib/accuracy";
import { updateQuestionFlags } from "@/lib/actions/questions";
import type { LectureSummary, QuestionWithStats } from "@/lib/api-client";
import {
  formatTimestamp,
  humanizeTopic,
  pluralize,
  tumLiveUrl,
} from "@/lib/format";
import { isProcessing } from "@/lib/lecture-status";
import {
  closeQuestion,
  openQuestion,
  useSelectedQuestionId,
} from "@/lib/question-selection";
import { cn } from "@/lib/utils";

type Filter =
  "all" | "attention" | "downvoted" | "unverified" | "mandatory" | "hidden";
type Sort = "time" | "accuracy" | "answers" | "downvoted";

const FILTERS: {
  value: Filter;
  label: string;
  test: (question: QuestionWithStats) => boolean;
}[] = [
  { value: "all", label: "All", test: () => true },
  { value: "attention", label: "Needs attention", test: needsAttention },
  {
    value: "downvoted",
    label: "Downvoted",
    test: (question) => question.stats.thumbs_down > 0,
  },
  {
    value: "unverified",
    label: "Unverified",
    test: (question) => !question.is_verified_by_lecturer,
  },
  {
    value: "mandatory",
    label: "Mandatory",
    test: (question) => question.is_pinned_mandatory,
  },
  { value: "hidden", label: "Hidden", test: (question) => !question.is_active },
];

const SORTS: { value: Sort; label: string }[] = [
  { value: "time", label: "Lecture time" },
  { value: "accuracy", label: "Lowest accuracy" },
  { value: "answers", label: "Most answers" },
  { value: "downvoted", label: "Most downvoted" },
];

function compare(sort: Sort) {
  return (a: QuestionWithStats, b: QuestionWithStats) => {
    if (sort === "accuracy") {
      const left = answeredCount(a) > 0 ? a.stats.accuracy : null;
      const right = answeredCount(b) > 0 ? b.stats.accuracy : null;
      if (left !== right) {
        if (left === null) return 1;
        if (right === null) return -1;
        return left - right;
      }
    }
    if (sort === "answers") {
      const difference = answeredCount(b) - answeredCount(a);
      if (difference !== 0) return difference;
    }
    if (sort === "downvoted") {
      const downDiff = b.stats.thumbs_down - a.stats.thumbs_down;
      if (downDiff !== 0) return downDiff;
      const upDiff = a.stats.thumbs_up - b.stats.thumbs_up;
      if (upDiff !== 0) return upDiff;
    }
    return a.answer_timestamp_sec - b.answer_timestamp_sec;
  };
}

function EmptyQuestions({ lecture }: { lecture: LectureSummary }) {
  const processing = isProcessing(lecture.status);
  const Icon = processing ? Loader2Icon : ListChecksIcon;
  const message = processing
    ? "The AI is generating questions. The first quiz appears as soon as the first ~25 minutes are processed."
    : lecture.status === "failed"
      ? "No questions could be generated because processing failed. You can still add your own questions."
      : "This lecture has no questions yet. Add your own to build a quiz.";
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-6 py-12 text-center">
      <Icon
        className={cn(
          "size-6 text-muted-foreground",
          processing && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

function FeedbackCounts({
  thumbsUp,
  thumbsDown,
}: {
  thumbsUp: number;
  thumbsDown: number;
}) {
  if (thumbsUp === 0 && thumbsDown === 0) {
    return (
      <span className="hidden text-caption text-muted-foreground lg:inline">
        —<span className="sr-only">No feedback yet</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-caption tabular-nums">
      <span
        className={cn(
          "inline-flex items-center gap-1",
          thumbsUp > 0 ? "text-foreground" : "text-muted-foreground",
        )}
        aria-label={`${thumbsUp} thumbs up`}
      >
        <ThumbsUpIcon
          className="size-3.5 text-emerald-600 dark:text-emerald-400"
          aria-hidden
        />
        {thumbsUp}
      </span>
      <span
        className={cn(
          "inline-flex items-center gap-1",
          thumbsDown > 0
            ? "font-medium text-status-critical"
            : "text-muted-foreground",
        )}
        aria-label={`${thumbsDown} thumbs down`}
      >
        <ThumbsDownIcon className="size-3.5" aria-hidden />
        {thumbsDown}
      </span>
    </span>
  );
}

function QuestionRow({
  question,
  courseSlug,
  selected,
}: {
  question: QuestionWithStats;
  courseSlug: string;
  selected: boolean;
}) {
  const answered = answeredCount(question);
  const time = formatTimestamp(question.answer_timestamp_sec);
  return (
    <li
      data-question-row
      data-selected={selected ? "" : undefined}
      className="group/row relative flex gap-3 px-4 py-3 transition-colors hover:bg-muted/60 lg:grid lg:grid-cols-[4.5rem_minmax(0,1fr)_11.5rem_8rem_6.5rem_4.5rem] lg:items-center lg:gap-x-4 lg:px-5 data-selected:bg-primary/[0.07]"
    >
      <div className="w-14 shrink-0 lg:w-auto">
        <a
          href={tumLiveUrl(
            courseSlug,
            question.tum_stream_id,
            question.answer_timestamp_sec,
          )}
          target="_blank"
          rel="noreferrer"
          className="relative z-10 -ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-sm font-medium tabular-nums transition-colors hover:bg-background hover:text-primary hover:ring-1 hover:ring-border focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label={`Watch from ${time} in TUM Live (opens in a new tab)`}
        >
          <PlayIcon
            className="size-3 fill-current text-muted-foreground"
            aria-hidden
          />
          {time}
        </a>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 lg:contents">
        <div
          className={cn(
            "flex min-w-0 flex-col gap-1",
            !question.is_active && "opacity-60",
          )}
        >
          <QuestionLink
            questionId={question.id}
            data-row-link
            className="line-clamp-2 text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {question.question_text}
          </QuestionLink>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground">
            <span className="truncate">
              {humanizeTopic(question.topic_tag)}
            </span>
            {question.source === "lecturer" && (
              <QuestionSource source={question.source} short />
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 empty:hidden lg:empty:block">
          <QuestionStatusBadges flags={question} />
        </div>

        <div className="flex items-center gap-4 lg:contents">
          <AccuracyMeter
            fraction={answered > 0 ? question.stats.accuracy : null}
            className="w-28 lg:w-auto"
          />
          <FeedbackCounts
            thumbsUp={question.stats.thumbs_up}
            thumbsDown={question.stats.thumbs_down}
          />
          <span
            className={cn(
              "text-caption text-muted-foreground tabular-nums lg:text-right lg:text-sm",
              answered > 0 ? "lg:text-foreground" : "max-lg:hidden",
            )}
          >
            {answered}
            <span className="lg:sr-only">
              {" "}
              {answered === 1 ? "answer" : "answers"}
            </span>
          </span>
        </div>
      </div>
    </li>
  );
}

export function QuestionBrowser({
  lecture,
  questions,
}: {
  lecture: LectureSummary;
  questions: QuestionWithStats[];
}) {
  const [items, applyFlags] = useOptimistic(
    questions,
    (current, update: { id: string; patch: Partial<QuestionFlags> }) =>
      current.map((question) =>
        question.id === update.id ? { ...question, ...update.patch } : question,
      ),
  );
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("time");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const selectedId = useSelectedQuestionId();

  const counts = Object.fromEntries(
    FILTERS.map((entry) => [entry.value, items.filter(entry.test).length]),
  ) as Record<Filter, number>;
  const activeFilter =
    FILTERS.find((entry) => entry.value === filter) ?? FILTERS[0];
  const needle = deferredQuery.trim().toLocaleLowerCase();
  const visible = items
    .filter(activeFilter.test)
    .filter(
      (question) =>
        needle === "" ||
        question.question_text.toLocaleLowerCase().includes(needle) ||
        question.topic_tag.toLocaleLowerCase().includes(needle),
    )
    .sort(compare(sort));

  // Keep showing the last question while the sheet animates out.
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  if (selectedId !== null && selectedId !== lastSelectedId) {
    setLastSelectedId(selectedId);
  }
  const open = items.some((question) => question.id === selectedId);
  const selected =
    items.find((question) => question.id === (selectedId ?? lastSelectedId)) ??
    null;
  // Step through what the list shows; fall back to all questions when the
  // open question is filtered out.
  const sequence =
    selected && !visible.includes(selected)
      ? [...items].sort(compare(sort))
      : visible;
  const position = selected ? sequence.indexOf(selected) : -1;
  const previous = position > 0 ? sequence[position - 1] : null;
  const next =
    position >= 0 && position < sequence.length - 1
      ? sequence[position + 1]
      : null;

  function changeFlags(id: string, patch: Partial<QuestionFlags>) {
    startTransition(async () => {
      applyFlags({ id, patch });
      const result = await updateQuestionFlags(id, patch);
      if (!result.ok) {
        toast.error("Couldn't update the question", {
          description: result.message,
        });
      }
    });
  }

  const verified = items.filter((q) => q.is_verified_by_lecturer).length;
  const shown = items.filter((q) => q.is_active).length;

  return (
    <section
      id="questions"
      aria-labelledby="questions-heading"
      className="flex scroll-mt-20 flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="questions-heading"
          className="text-[1.0625rem] font-semibold tracking-tight"
        >
          Questions
        </h2>
        <p className="text-caption text-muted-foreground">
          {pluralize(items.length, "question")}. {shown} shown to students,{" "}
          {verified} verified by you.
        </p>
      </div>

      {items.length === 0 ? (
        <EmptyQuestions lecture={lecture} />
      ) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 lg:pb-0">
              <ToggleGroup
                aria-label="Filter questions"
                value={[filter]}
                onValueChange={(value) => {
                  const nextFilter = value[0] as Filter | undefined;
                  if (nextFilter) {
                    setFilter(nextFilter);
                  }
                }}
                spacing={0}
                className="gap-0.5 rounded-lg bg-muted p-0.5"
              >
                {FILTERS.map((entry) => (
                  <ToggleGroupItem
                    key={entry.value}
                    value={entry.value}
                    className="h-8 gap-1.5 rounded-md px-3 text-caption text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm aria-pressed:ring-1 aria-pressed:ring-border dark:aria-pressed:bg-foreground/10"
                  >
                    {entry.label}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {counts[entry.value]}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="flex items-center gap-2">
              <InputGroup className="h-9 min-w-0 flex-1 bg-card lg:w-64 lg:flex-none">
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search questions"
                  aria-label="Search questions or topics"
                />
              </InputGroup>
              <Select
                items={SORTS}
                value={sort}
                onValueChange={(value) => {
                  if (value) {
                    setSort(value as Sort);
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Sort questions"
                  className="h-9 w-40 shrink-0 bg-card shadow-xs sm:w-44 dark:shadow-none"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORTS.map((entry) => (
                    <SelectItem key={entry.value} value={entry.value}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="border-y">
            <div
              aria-hidden
              className="hidden grid-cols-[4.5rem_minmax(0,1fr)_11.5rem_8rem_6.5rem_4.5rem] gap-x-4 border-b px-5 py-2.5 text-caption text-muted-foreground lg:grid"
            >
              <span>Time</span>
              <span>Question</span>
              <span>Status</span>
              <span>Accuracy</span>
              <span>Feedback</span>
              <span className="text-right">Answers</span>
            </div>
            {visible.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <SearchXIcon
                  className="size-6 text-muted-foreground"
                  aria-hidden
                />
                <p className="text-sm text-muted-foreground">
                  No question matches these filters.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setFilter("all");
                    setQuery("");
                  }}
                >
                  Clear filters
                </Button>
              </div>
            ) : (
              <ul className="divide-y" aria-label="Questions">
                {visible.map((question) => (
                  <QuestionRow
                    key={question.id}
                    question={question}
                    courseSlug={lecture.course.slug}
                    selected={question.id === selectedId}
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <Sheet
        open={open}
        onOpenChange={(open) => {
          if (!open) {
            closeQuestion();
          }
        }}
      >
        <SheetContent
          side="right"
          className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
        >
          {selected && (
            <QuestionDetails
              key={selected.id}
              question={selected}
              courseSlug={lecture.course.slug}
              position={position + 1}
              total={sequence.length}
              onPrevious={previous ? () => openQuestion(previous.id) : null}
              onNext={next ? () => openQuestion(next.id) : null}
              onFlagsChange={(patch) => changeFlags(selected.id, patch)}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
