/**
 * "Practice weak areas": three brand-new questions that the backend writes
 * from the transcript and slides behind the student's wrong and skipped
 * answers, answered right here. They are not stored anywhere.
 */
import { useEffect, useRef, useState } from "react";

import { ListChecks, LoaderCircle, RotateCw, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { WeakSpotRequest } from "@/lib/api-client";
import type { AskedQuestion } from "@/lib/export/asked-questions";
import { sendBackgroundMessage } from "@/lib/messaging";

import {
  itemFromGenerated,
  WEAK_SPOT_QUESTION_COUNT,
  weakSpotRequest,
  type PracticeItem,
} from "./model";
import { PracticeRunner } from "./practice-runner";

type PracticeState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: PracticeItem[]; round: number };

/** Asks the backend for new questions; never throws. */
async function requestPractice(
  tumStreamId: number,
  request: WeakSpotRequest,
  round: number,
): Promise<PracticeState> {
  const result = await sendBackgroundMessage({
    type: "generateWeakSpotQuestions",
    tum_stream_id: tumStreamId,
    request,
  });
  if (!result.ok) {
    return {
      status: "error",
      message:
        result.status === 409
          ? "This part of the lecture isn't ready for practice questions yet. Try again in a few minutes."
          : result.error,
    };
  }
  if (result.data.questions.length === 0) {
    return {
      status: "error",
      message: "No practice questions could be written for these topics.",
    };
  }
  return {
    status: "ready",
    round,
    items: result.data.questions.map((question, index) =>
      itemFromGenerated(question, index, Math.random),
    ),
  };
}

export function PracticeView({
  asked,
  tumStreamId,
  language,
  startOffsetSec,
  focusKey,
  onRewatch,
  onBack,
}: {
  asked: readonly AskedQuestion[];
  tumStreamId: number;
  language: string | undefined;
  startOffsetSec: number;
  focusKey: number;
  onRewatch: (recordingSec: number) => void;
  onBack: () => void;
}) {
  const [state, setState] = useState<PracticeState>({ status: "loading" });
  const [request] = useState(() => weakSpotRequest(asked));
  /** Bumped by "Try again" and "New questions" to ask again. */
  const [attempt, setAttempt] = useState(1);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let active = true;
    void requestPractice(tumStreamId, request, attempt).then((next) => {
      if (active) {
        setState(next);
      }
    });
    return () => {
      active = false;
    };
  }, [tumStreamId, request, attempt]);

  function generate() {
    setState({ status: "loading" });
    setAttempt((current) => current + 1);
  }

  useEffect(() => {
    if (state.status !== "ready") {
      statusRef.current?.focus({ preventScroll: true });
    }
  }, [state.status, focusKey]);

  if (state.status === "loading") {
    return (
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className="flex items-center gap-2 py-6 text-sm text-muted-foreground outline-none"
      >
        <LoaderCircle
          className="size-4 shrink-0 animate-spin"
          aria-hidden="true"
        />
        Writing {WEAK_SPOT_QUESTION_COUNT} new questions on the topics you
        struggled with. This can take up to a minute.
      </p>
    );
  }

  if (state.status === "error") {
    return (
      <div className="flex flex-col gap-3">
        <p
          ref={statusRef}
          tabIndex={-1}
          role="alert"
          className="text-sm text-destructive outline-none"
        >
          {state.message}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onBack}>
            <ListChecks aria-hidden="true" />
            Back to summary
          </Button>
          <Button onClick={generate}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        New AI-generated questions on the parts of the lecture you found
        hardest.
      </p>
      <PracticeRunner
        key={state.round}
        entries={state.items.map((item) => ({ status: "ready", item }))}
        language={language}
        startOffsetSec={startOffsetSec}
        focusKey={focusKey}
        onRewatch={onRewatch}
        finishedActions={
          <>
            <Button variant="outline" onClick={generate}>
              <RotateCw aria-hidden="true" />
              New questions
            </Button>
            <Button onClick={onBack} className="focus-visible:ring-ring/60">
              <ListChecks aria-hidden="true" />
              Back to summary
            </Button>
          </>
        }
      />
    </>
  );
}
