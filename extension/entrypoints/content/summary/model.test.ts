import { describe, expect, it } from "vitest";

import type { RephraseOut } from "@/lib/api-client";
import type { AskedQuestion, AskedResult } from "@/lib/export/asked-questions";
import { question } from "@/lib/quiz/test-fixtures";

import {
  answerPracticeItem,
  itemFromGenerated,
  itemFromQuestion,
  itemFromRephrase,
  MAX_WEAK_SPOT_WINDOWS,
  mergeWindows,
  needsFreshRephrase,
  retryTargets,
  weakSpotRequest,
} from "./model";

/** A deterministic random source cycling through `values`. */
function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++ % values.length]!;
}

function asked(
  id: string,
  result: AskedResult,
  window: [number, number] = [0, 100],
): AskedQuestion {
  return {
    question: question(id, window[1], {
      covered_start_sec: window[0],
      covered_end_sec: window[1],
    }),
    answer: {
      questionId: id,
      blockId: "b",
      selectedOptionIndex: result === "skipped" ? null : 1,
      isCorrect: result === "correct",
      skipped: result === "skipped",
      rewatchedBeforeAnswer: false,
      answeredAt: 0,
    },
    result,
    retry: null,
    quizNumber: 1,
    quizPlayerSec: 0,
    answerPlayerSec: window[1],
    rewatchUrl: "https://live.rbg.tum.de/w/x/1",
  };
}

const rephrase: RephraseOut = {
  id: "r1",
  question_id: "q1",
  question_text: "Reworded?",
  options: ["w", "x", "y", "z"],
  correct_option_index: 2,
  explanation: "New wording.",
  created_at: "2026-11-28T00:00:00Z",
};

describe("retryTargets", () => {
  it("rephrases wrong answers and reshuffles skipped ones", () => {
    const targets = retryTargets([
      asked("q1", "wrong"),
      asked("q2", "correct"),
      asked("q3", "skipped"),
    ]);
    expect(targets.map((t) => [t.question.id, t.form])).toEqual([
      ["q1", "rephrase"],
      ["q3", "shuffle"],
    ]);
  });
});

describe("needsFreshRephrase", () => {
  it("asks for a new wording when none is stored or it was used", () => {
    expect(needsFreshRephrase(undefined, null)).toBe(true);
    expect(needsFreshRephrase(rephrase, null)).toBe(false);
    expect(needsFreshRephrase(rephrase, "other")).toBe(false);
    expect(needsFreshRephrase(rephrase, "r1")).toBe(true);
  });
});

describe("practice items", () => {
  it("shows a skipped question with its options in a new order", () => {
    const item = itemFromQuestion(question("q3", 50), sequence(0));
    expect(item.order).not.toEqual([0, 1, 2, 3]);
    expect([...item.order].sort()).toEqual([0, 1, 2, 3]);
    expect(item.rephraseId).toBeNull();
    expect(item.questionId).toBe("q3");
  });

  it("keeps the original question's rewatch time for a rephrase", () => {
    const item = itemFromRephrase(question("q1", 321), rephrase, sequence(0.5));
    expect(item.text).toBe("Reworded?");
    expect(item.answerTimestampSec).toBe(321);
    expect(item.rephraseId).toBe("r1");
    expect(item.questionId).toBe("q1");
    expect(item.note).toBe("Reworded question");
  });

  it("scores answers by display position", () => {
    const item = itemFromRephrase(question("q1", 1), rephrase, sequence(0.99));
    const correctDisplay = item.order.indexOf(2);
    expect(answerPracticeItem(item, correctDisplay)).toEqual({
      selectedOptionIndex: 2,
      isCorrect: true,
    });
    const wrongDisplay = (correctDisplay + 1) % 4;
    expect(answerPracticeItem(item, wrongDisplay)?.isCorrect).toBe(false);
    expect(answerPracticeItem(item, 7)).toBeNull();
  });

  it("turns generated questions into unlinked items", () => {
    const item = itemFromGenerated(
      {
        id: "g",
        question_text: "New?",
        options: ["a", "b", "c", "d"],
        correct_option_index: 0,
        explanation: "e",
        answer_timestamp_sec: 99,
        covered_start_sec: 0,
        covered_end_sec: 99,
        topic_tag: "Topic",
      },
      0,
      sequence(0.3),
    );
    expect(item.questionId).toBeNull();
    expect(item.note).toBe("Topic");
    expect(item.key).toBe("generated-0-g");
  });
});

describe("mergeWindows", () => {
  it("merges overlapping and touching windows and drops empty ones", () => {
    expect(
      mergeWindows([
        { start_sec: 300, end_sec: 400 },
        { start_sec: 0, end_sec: 100 },
        { start_sec: 100, end_sec: 150 },
        { start_sec: 350, end_sec: 380 },
        { start_sec: 500, end_sec: 500 },
        { start_sec: -20, end_sec: 10 },
      ]),
    ).toEqual([
      { start_sec: 0, end_sec: 150 },
      { start_sec: 300, end_sec: 400 },
    ]);
  });
});

describe("weakSpotRequest", () => {
  it("uses the wrong and skipped questions and their windows", () => {
    expect(
      weakSpotRequest([
        asked("q1", "skipped", [500, 600]),
        asked("q2", "correct", [0, 100]),
        asked("q3", "wrong", [550, 700]),
      ]),
    ).toEqual({
      question_ids: ["q3", "q1"],
      time_windows: [{ start_sec: 500, end_sec: 700 }],
      count: 3,
    });
  });

  it("falls back to every asked question without mistakes", () => {
    const request = weakSpotRequest([asked("q2", "correct", [0, 100])]);
    expect(request.question_ids).toEqual(["q2"]);
  });

  it("leaves the choice to the backend when nothing was asked", () => {
    expect(weakSpotRequest([])).toEqual({ count: 3 });
  });

  it("keeps at most the backend's number of windows", () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      asked(`q${i}`, "wrong", [i * 1000, i * 1000 + 10 + i]),
    );
    const request = weakSpotRequest(many);
    expect(request.time_windows).toHaveLength(MAX_WEAK_SPOT_WINDOWS);
    // The longest windows survive, in time order.
    expect(request.time_windows?.[0]?.start_sec).toBe(10_000);
  });
});
