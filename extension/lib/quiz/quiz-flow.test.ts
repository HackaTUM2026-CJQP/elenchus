import { describe, expect, it } from "vitest";

import {
  answerQuestion,
  beginRewatch,
  currentQuestion,
  endRewatch,
  flowScore,
  identityOrder,
  nextQuestion,
  reshuffleOrder,
  shuffled,
  skipQuiz,
  startQuizFlow,
  type QuestionResult,
} from "./quiz-flow";
import { question } from "./test-fixtures";

const questions = [
  question("a", 100, { correct_option_index: 0 }),
  question("b", 200, { correct_option_index: 2 }),
  question("c", 300, { correct_option_index: 3 }),
];

/** A deterministic sequence of "random" numbers. */
function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++ % values.length]!;
}

function start(previousResults?: Map<string, QuestionResult>) {
  return startQuizFlow({
    blockId: "slot-1",
    breakSlotId: 1,
    triggerTimeSec: 1200,
    resumeAtPlayerSec: 1190,
    questions,
    previousResults,
  });
}

describe("quiz flow", () => {
  it("starts at the first question in stored option order", () => {
    const state = start();
    expect(state.phase).toBe("question");
    expect(state.index).toBe(0);
    expect(state.order).toEqual([0, 1, 2, 3]);
    expect(currentQuestion(state)?.id).toBe("a");
  });

  it("gives feedback on a correct answer", () => {
    const result = answerQuestion(start(), 0);
    expect(result?.state.phase).toBe("feedback");
    expect(result?.state.results[0]).toBe("correct");
    expect(result?.outcome).toEqual({
      questionId: "a",
      selectedOptionIndex: 0,
      isCorrect: true,
      rewatchedBeforeAnswer: false,
    });
  });

  it("maps the display position to the stored option index", () => {
    const state = { ...start(), order: [3, 2, 1, 0] };
    const result = answerQuestion(state, 3);
    expect(result?.outcome.selectedOptionIndex).toBe(0);
    expect(result?.outcome.isCorrect).toBe(true);
    const wrong = answerQuestion(state, 0);
    expect(wrong?.outcome.selectedOptionIndex).toBe(3);
    expect(wrong?.state.results[0]).toBe("wrong");
  });

  it("ignores a second answer and answers while rewatching", () => {
    const answered = answerQuestion(start(), 1)!.state;
    expect(answerQuestion(answered, 0)).toBeNull();
    expect(answerQuestion(beginRewatch(start()), 0)).toBeNull();
    expect(answerQuestion(start(), 7)).toBeNull();
  });

  it("goes through the block to the summary", () => {
    let state = answerQuestion(start(), 0)!.state;
    state = nextQuestion(state);
    expect(state.index).toBe(1);
    expect(state.phase).toBe("question");
    state = answerQuestion(state, 0)!.state;
    state = nextQuestion(answerQuestion(nextQuestion(state), 3)!.state);
    expect(state.phase).toBe("summary");
    expect(flowScore(state)).toEqual({
      correct: 2,
      answered: 3,
      skipped: 0,
      total: 3,
    });
  });

  it("does not advance before an answer", () => {
    const state = start();
    expect(nextQuestion(state)).toBe(state);
  });

  it("marks a question as rewatched before it was answered", () => {
    const rewatching = beginRewatch(start());
    expect(rewatching.rewatching).toBe(true);
    const back = endRewatch(rewatching, sequence(0));
    expect(back.rewatching).toBe(false);
    const result = answerQuestion(back, 0);
    expect(result?.outcome.rewatchedBeforeAnswer).toBe(true);
  });

  it("reshuffles the options when the student comes back", () => {
    const back = endRewatch(beginRewatch(start()), sequence(0, 0, 0));
    expect(back.order).not.toEqual([0, 1, 2, 3]);
    expect([...back.order].sort()).toEqual([0, 1, 2, 3]);
  });

  it("keeps the order when rewatching after the answer", () => {
    const answered = answerQuestion(start(), 1)!.state;
    const rewatching = beginRewatch(answered);
    expect(rewatching.rewatchedBeforeAnswer).toBe(false);
    const back = endRewatch(rewatching, sequence(0));
    expect(back.order).toEqual(answered.order);
    expect(back.phase).toBe("feedback");
  });

  it("resets the rewatch flag for the next question", () => {
    const back = endRewatch(beginRewatch(start()), sequence(0.5));
    const answered = answerQuestion(back, 0)!.state;
    expect(nextQuestion(answered).rewatchedBeforeAnswer).toBe(false);
  });

  it("counts open questions as skipped when the quiz is skipped", () => {
    const answered = answerQuestion(start(), 1)!.state;
    const { state, skippedQuestionIds } = skipQuiz(answered);
    expect(skippedQuestionIds).toEqual(["b", "c"]);
    expect(state.results).toEqual(["wrong", "skipped", "skipped"]);
    expect(flowScore(state)).toEqual({
      correct: 0,
      answered: 1,
      skipped: 2,
      total: 3,
    });
  });

  it("continues a block at the first open question after a reload", () => {
    const state = start(new Map([["a", "correct"]]));
    expect(state.index).toBe(1);
    expect(state.phase).toBe("question");
    expect(state.results).toEqual(["correct", null, null]);
  });

  it("shows the summary of a block without open questions", () => {
    const state = start(
      new Map<string, QuestionResult>([
        ["a", "correct"],
        ["b", "wrong"],
        ["c", "skipped"],
      ]),
    );
    expect(state.phase).toBe("summary");
  });
});

describe("shuffling", () => {
  it("keeps every item", () => {
    const items = identityOrder(4);
    expect([...shuffled(items, Math.random)].sort()).toEqual(items);
  });

  it("always returns a different order", () => {
    // A random source that would keep the order: the fallback rotates.
    const keep = () => 0.999;
    expect(reshuffleOrder([0, 1, 2, 3], keep)).not.toEqual([0, 1, 2, 3]);
    expect(reshuffleOrder([0], keep)).toEqual([0]);
  });
});
