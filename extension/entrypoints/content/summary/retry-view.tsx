/**
 * "Retry mistakes": asks the wrongly answered questions again in a fresh
 * wording (prepared right after the wrong answer, or requested now) and the
 * skipped ones with their options in a new order. Every retry is stored in
 * the lecture's session; retries never reach the lecturer's statistics.
 */
import { useEffect, useState } from "react";

import { ListChecks } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { RephraseOut } from "@/lib/api-client";
import type { AskedQuestion } from "@/lib/export/asked-questions";
import { sendBackgroundMessage } from "@/lib/messaging";
import {
  recordRetry,
  storeRephrase,
  type LectureSession,
} from "@/lib/session-store";

import {
  itemFromQuestion,
  itemFromRephrase,
  needsFreshRephrase,
  retryTargets,
  type PracticeItem,
  type RetryTarget,
} from "./model";
import { PracticeRunner, type RoundEntry } from "./practice-runner";

const ORIGINAL_NOTE = "Original question, options shuffled";

type EntryState =
  { status: "ready"; item: PracticeItem } | { status: "loading" };

/** The first form of every retry: ready, or waiting for a new wording. */
function initialEntries(
  targets: readonly RetryTarget[],
  session: LectureSession,
): EntryState[] {
  return targets.map((target) => {
    const id = target.question.id;
    if (target.form === "shuffle") {
      return {
        status: "ready",
        item: itemFromQuestion(target.question, Math.random),
      };
    }
    const stored = session.rephrases[id];
    if (
      stored &&
      !needsFreshRephrase(stored, session.retries[id]?.rephraseId)
    ) {
      return {
        status: "ready",
        item: itemFromRephrase(target.question, stored, Math.random),
      };
    }
    return { status: "loading" };
  });
}

export function RetryView({
  asked,
  session,
  language,
  startOffsetSec,
  focusKey,
  onRewatch,
  onBack,
}: {
  asked: readonly AskedQuestion[];
  session: LectureSession;
  language: string | undefined;
  startOffsetSec: number;
  focusKey: number;
  onRewatch: (recordingSec: number) => void;
  onBack: () => void;
}) {
  // Fixed when the round starts: answering a retry changes the session.
  const [round] = useState(() => {
    const targets = retryTargets(asked);
    return {
      targets,
      initial: initialEntries(targets, session),
      rephrases: session.rephrases,
    };
  });
  const [entries, setEntries] = useState<EntryState[]>(round.initial);
  const tumStreamId = session.tumStreamId;

  useEffect(() => {
    let active = true;
    const settle = (index: number, item: PracticeItem) => {
      if (!active) {
        return;
      }
      setEntries((current) =>
        current.map((entry, i) =>
          i === index && entry.status === "loading"
            ? { status: "ready", item }
            : entry,
        ),
      );
    };
    round.targets.forEach((target, index) => {
      if (round.initial[index]?.status !== "loading") {
        return;
      }
      const stored: RephraseOut | undefined =
        round.rephrases[target.question.id];
      void sendBackgroundMessage({
        type: "rephraseQuestion",
        question_id: target.question.id,
        // A stored wording was used in an earlier retry: ask for a new one.
        force_new: stored !== undefined,
      }).then((result) => {
        if (result.ok) {
          settle(
            index,
            itemFromRephrase(target.question, result.data, Math.random),
          );
          void storeRephrase(tumStreamId, result.data).catch((error: unknown) =>
            console.error("Could not save the rephrased question:", error),
          );
          return;
        }
        console.warn("Could not rephrase the question:", result.error);
        settle(
          index,
          stored
            ? itemFromRephrase(target.question, stored, Math.random)
            : itemFromQuestion(target.question, Math.random, ORIGINAL_NOTE),
        );
      });
    });
    return () => {
      active = false;
    };
  }, [round, tumStreamId]);

  const runnerEntries: RoundEntry[] = entries.map((entry, index) => {
    if (entry.status === "ready") {
      return entry;
    }
    const target = round.targets[index]!;
    return {
      status: "loading",
      key: `loading-${target.question.id}`,
      label: "Rewording this question so you can't rely on memory…",
      fallback: {
        label: "Use the original question",
        run: () =>
          setEntries((current) =>
            current.map((e, i) =>
              i === index && e.status === "loading"
                ? {
                    status: "ready",
                    item: itemFromQuestion(
                      target.question,
                      Math.random,
                      ORIGINAL_NOTE,
                    ),
                  }
                : e,
            ),
          ),
      },
    };
  });

  if (round.targets.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Nothing to retry: you answered every question correctly.
        </p>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onBack}>
            <ListChecks aria-hidden="true" />
            Back to summary
          </Button>
        </div>
      </div>
    );
  }

  return (
    <PracticeRunner
      entries={runnerEntries}
      language={language}
      startOffsetSec={startOffsetSec}
      focusKey={focusKey}
      onRewatch={onRewatch}
      onAnswer={(item, outcome) => {
        if (!item.questionId) {
          return;
        }
        void recordRetry(tumStreamId, {
          questionId: item.questionId,
          rephraseId: item.rephraseId,
          selectedOptionIndex: outcome.selectedOptionIndex,
          isCorrect: outcome.isCorrect,
        }).catch((error: unknown) =>
          console.error("Could not save the retry:", error),
        );
      }}
      finishedActions={
        <Button onClick={onBack} className="focus-visible:ring-ring/60">
          <ListChecks aria-hidden="true" />
          Back to summary
        </Button>
      }
    />
  );
}
