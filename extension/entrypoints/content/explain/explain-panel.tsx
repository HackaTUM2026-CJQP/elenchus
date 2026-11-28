/**
 * The compact explanation panel in the player's bottom-right corner: the
 * AI's account of the last minutes, follow-up questions and answers, and a
 * question field. It is not modal: the video stays visible next to it, and
 * playing the video closes it.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { cn } from "cn";
import { ArrowUp, RotateCcw, Sparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  canAskFollowUp,
  MAX_QUESTION_CHARS,
  normalizeQuestion,
  type ExplainConversation,
} from "@/lib/explain/conversation";
import { formatClock } from "@/lib/format";

import { isPlainKey } from "../dialog-keys";
import type { ExplainActions } from "./explain-controller";
import { Markdown } from "./markdown";

/** The backend explains this many seconds before the pause. */
const WINDOW_SEC = 180;

export interface ExplainPanelProps {
  conversation: ExplainConversation;
  /** Player time = recording time − startOffset. */
  startOffsetSec: number;
  /** Changes when the panel should take the focus. */
  focusKey: number;
  actions: ExplainActions;
}

export function ExplainPanel({
  conversation,
  startOffsetSec,
  focusKey,
  actions,
}: ExplainPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState("");

  const { turns, status, error } = conversation;
  const canAsk = canAskFollowUp(conversation);
  const initialLoading = status === "loading" && turns.length === 0;

  const windowStart = conversation.window
    ? conversation.window.startSec - startOffsetSec
    : conversation.anchorPlayerSec - WINDOW_SEC;
  const windowEnd = conversation.window
    ? conversation.window.endSec - startOffsetSec
    : conversation.anchorPlayerSec;
  const range = `${formatClock(Math.max(0, windowStart))} – ${formatClock(windowEnd)}`;

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, [focusKey]);

  // Keep the newest message in view.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [turns.length, status]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && isPlainKey(event)) {
      event.preventDefault();
      actions.close();
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.ask(draft)) {
      setDraft("");
    }
    inputRef.current?.focus({ preventScroll: true });
  }

  return (
    <section
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="pointer-events-auto absolute right-2 bottom-12 left-2 flex max-h-[calc(100%-4rem)] flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl ring-1 ring-foreground/10 outline-none @md:right-4 @md:bottom-16 @md:left-auto @md:max-h-[calc(100%-5.5rem)] @md:w-[22rem] @3xl:w-[26rem]"
    >
      <header className="flex items-start gap-2 border-b border-border px-3 py-2.5">
        <Sparkles
          className="mt-0.5 size-4 shrink-0 text-violet-600 dark:text-violet-300"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-sm leading-5 font-semibold">
            What just happened
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            <span className="sr-only">Explains the lecture from </span>
            {range}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => actions.close()}
          aria-label="Close the explanation"
          title="Close (Esc)"
        >
          <X aria-hidden="true" />
        </Button>
      </header>

      <div
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-3"
        aria-live="polite"
        aria-busy={status === "loading"}
      >
        {turns.map((turn, index) =>
          turn.role === "assistant" ? (
            <div key={index} className="text-sm leading-relaxed">
              <Markdown source={turn.content} />
            </div>
          ) : (
            <p
              key={index}
              className="ml-6 self-end rounded-lg bg-primary px-3 py-1.5 text-sm break-words whitespace-pre-wrap text-primary-foreground"
            >
              {turn.content}
            </p>
          ),
        )}
        {status === "loading" ? <LoadingNote initial={initialLoading} /> : null}
        {status === "error" && error ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <p>{error}</p>
            <Button variant="outline" size="sm" onClick={() => actions.retry()}>
              <RotateCcw aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : null}
      </div>

      <form
        onSubmit={onSubmit}
        className="flex items-center gap-2 border-t border-border px-3 py-2"
      >
        <label htmlFor={`${titleId}-question`} className="sr-only">
          Ask a follow-up question
        </label>
        <input
          id={`${titleId}-question`}
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={MAX_QUESTION_CHARS}
          autoComplete="off"
          placeholder={
            turns.length === 0 ? "Ask once it's explained…" : "Ask a follow-up…"
          }
          className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        />
        <Button
          type="submit"
          size="icon"
          disabled={!canAsk || normalizeQuestion(draft) === null}
          aria-label="Send the question"
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      </form>
      <p className="px-3 pb-2 text-[0.7rem] text-muted-foreground">
        AI-generated from the lecture. It can be wrong. Sends this frame and
        your questions to the quiz server, which doesn&apos;t store them.
      </p>
    </section>
  );
}

function LoadingNote({ initial }: { initial: boolean }) {
  return (
    <div className="flex flex-col gap-2" role="status">
      <p className="text-xs text-muted-foreground">
        {initial ? "Explaining the last few minutes…" : "Thinking…"}
      </p>
      <div className="flex flex-col gap-1.5" aria-hidden="true">
        <span className="h-3 w-11/12 animate-pulse rounded bg-muted" />
        <span className="h-3 w-4/5 animate-pulse rounded bg-muted" />
        <span
          className={cn(
            "h-3 animate-pulse rounded bg-muted",
            initial ? "w-3/5" : "hidden",
          )}
        />
      </div>
    </div>
  );
}
