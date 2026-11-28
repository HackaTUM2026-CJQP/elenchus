import { describe, expect, it } from "vitest";

import {
  blockIdForSlot,
  nextQuizAfter,
  planQuizzes,
  quizCrossed,
  selectBlockQuestions,
  upcomingQuizzes,
  type SchedulerInput,
} from "./scheduler";
import { block, question, questionGrid, slot, slotGrid } from "./test-fixtures";

function input(overrides: Partial<SchedulerInput> = {}): SchedulerInput {
  return {
    breakSlots: slotGrid(300, 3600, 150),
    questions: questionGrid(200, 3600, 200),
    speechStartSec: 0,
    speechEndSec: 3600,
    processedUntilSec: 3600,
    fullyProcessed: false,
    frequency: { mode: "interval", minutes: 20 },
    questionsPerQuiz: 3,
    blocks: [],
    answeredQuestionIds: new Set(),
    ...overrides,
  };
}

const times = (plan: { timeSec: number }[]) => plan.map((q) => q.timeSec);

describe("planQuizzes: targets and snapping", () => {
  it("places a quiz at the first break slot after every interval target", () => {
    expect(times(planQuizzes(input()))).toEqual([1200, 2400, 3600]);
  });

  it("counts the interval from the start of the speech", () => {
    const plan = planQuizzes(
      input({ speechStartSec: 400, breakSlots: slotGrid(450, 3600, 150) }),
    );
    expect(plan[0]?.timeSec).toBe(1650);
  });

  it("snaps to the next slot after the target, never before it", () => {
    const plan = planQuizzes(
      input({ breakSlots: [slot(1, 1150), slot(2, 1260), slot(3, 2600)] }),
    );
    expect(plan[0]?.timeSec).toBe(1260);
  });

  it("prefers a better slot shortly after the first one past the target", () => {
    const plan = planQuizzes(
      input({
        breakSlots: [
          slot(1, 1210, 0.5),
          slot(2, 1290, 0.9),
          slot(3, 1400, 1.0),
        ],
      }),
    );
    expect(plan[0]?.timeSec).toBe(1290);
    expect(plan[0]?.blockId).toBe(blockIdForSlot(2));
  });

  it("never plans beyond the processed part of the lecture", () => {
    const plan = planQuizzes(input({ processedUntilSec: 2000 }));
    expect(times(plan)).toEqual([1200]);
  });

  it("keeps quizzes at least 10 minutes apart, also in count mode", () => {
    const plan = planQuizzes(
      input({
        speechEndSec: 1800,
        processedUntilSec: 1800,
        fullyProcessed: true,
        frequency: { mode: "count", times: 6 },
        questionsPerQuiz: 1,
      }),
    );
    const planned = times(plan);
    expect(planned.length).toBeGreaterThan(0);
    for (let i = 1; i < planned.length; i += 1) {
      expect(planned[i]! - planned[i - 1]!).toBeGreaterThanOrEqual(600);
    }
    expect(planned.length).toBeLessThanOrEqual(3);
  });

  it("spreads N quizzes over the speech, the last at its end", () => {
    const plan = planQuizzes(
      input({
        breakSlots: slotGrid(300, 6000, 150),
        questions: questionGrid(200, 6000, 200),
        speechEndSec: 6000,
        processedUntilSec: 6000,
        fullyProcessed: true,
        frequency: { mode: "count", times: 4 },
      }),
    );
    expect(times(plan)).toEqual([1500, 3000, 4500, 6000]);
  });

  it("uses the end-of-lecture slot when the last target lies beyond it", () => {
    const plan = planQuizzes(
      input({
        breakSlots: [slot(1, 1250), slot(2, 2100)],
        questions: questionGrid(200, 2100, 200),
        speechEndSec: 2100,
        processedUntilSec: 2100,
        fullyProcessed: true,
      }),
    );
    expect(times(plan)).toEqual([1250, 2100]);
  });

  it("does not use the last slot while later parts are still processing", () => {
    const plan = planQuizzes(
      input({
        breakSlots: [slot(1, 1250), slot(2, 2100)],
        questions: questionGrid(200, 2100, 200),
        processedUntilSec: 2100,
        fullyProcessed: false,
      }),
    );
    expect(times(plan)).toEqual([1250]);
  });

  it("ignores slots before the speech starts", () => {
    const plan = planQuizzes(
      input({
        speechStartSec: 1500,
        breakSlots: [slot(1, 1300), slot(2, 2700)],
      }),
    );
    expect(times(plan)).toEqual([2700]);
  });

  it("moves on to a later slot when a slot has no questions to ask", () => {
    const plan = planQuizzes(
      input({
        breakSlots: [slot(1, 1200), slot(2, 1500)],
        questions: [question("late", 1400)],
      }),
    );
    expect(times(plan)).toEqual([1500]);
    expect(plan[0]?.questionIds).toEqual(["late"]);
  });

  it("plans nothing without questions or slots", () => {
    expect(planQuizzes(input({ questions: [] }))).toEqual([]);
    expect(planQuizzes(input({ breakSlots: [] }))).toEqual([]);
  });

  it("follows a shorter interval right away", () => {
    const plan = planQuizzes(
      input({ frequency: { mode: "interval", minutes: 10 } }),
    );
    expect(times(plan)).toEqual([600, 1200, 1800, 2400, 3000, 3600]);
  });
});

describe("planQuizzes: question selection", () => {
  it("asks about the part since the previous quiz", () => {
    const plan = planQuizzes(input({ questionsPerQuiz: 5 }));
    const second = plan[1]!;
    const asked = second.questionIds.map((id) => Number(id.slice(1)));
    expect(asked.every((t) => t > 1200 && t <= 2400)).toBe(true);
    expect(second.windowStartSec).toBe(1200);
  });

  it("takes N questions from the settings", () => {
    const plan = planQuizzes(input({ questionsPerQuiz: 2 }));
    expect(plan.every((quiz) => quiz.questionIds.length === 2)).toBe(true);
  });

  it("never asks a question twice", () => {
    const plan = planQuizzes(input({ questionsPerQuiz: 5 }));
    const all = plan.flatMap((quiz) => quiz.questionIds);
    expect(new Set(all).size).toBe(all.length);
  });

  it("skips questions the student already answered", () => {
    const plan = planQuizzes(
      input({ answeredQuestionIds: new Set(["q1000", "q1200"]) }),
    );
    expect(plan[0]?.questionIds).not.toContain("q1000");
    expect(plan[0]?.questionIds).not.toContain("q1200");
  });
});

describe("selectBlockQuestions", () => {
  it("puts pinned questions first, then the most important ones", () => {
    const chosen = selectBlockQuestions(
      [
        question("a", 100, { importance_score: 9 }),
        question("b", 200, { importance_score: 2, is_pinned_mandatory: true }),
        question("c", 300, { importance_score: 7 }),
        question("d", 400, { importance_score: 8 }),
      ],
      2,
    );
    expect(chosen.map((q) => q.id)).toEqual(["a", "b"]);
  });

  it("returns the chosen questions in lecture order", () => {
    const chosen = selectBlockQuestions(
      [
        question("late", 900, { importance_score: 10 }),
        question("early", 100, { importance_score: 9 }),
        question("skip", 500, { importance_score: 1 }),
      ],
      2,
    );
    expect(chosen.map((q) => q.id)).toEqual(["early", "late"]);
  });

  it("handles a count of zero", () => {
    expect(selectBlockQuestions([question("a", 1)], 0)).toEqual([]);
  });
});

describe("planQuizzes: stored blocks", () => {
  it("keeps finished blocks in place and never asks them again", () => {
    const plan = planQuizzes(
      input({
        blocks: [block("slot-7", 1200, ["q1000", "q1200"], "finished", 7)],
        answeredQuestionIds: new Set(["q1000", "q1200"]),
      }),
    );
    const finished = plan.find((quiz) => quiz.blockId === "slot-7");
    expect(finished?.state).toBe("finished");
    expect(upcomingQuizzes(plan).map((q) => q.blockId)).not.toContain("slot-7");
    expect(times(upcomingQuizzes(plan))).toEqual([2400, 3600]);
  });

  it("resumes an unfinished block with its open questions", () => {
    const plan = planQuizzes(
      input({
        blocks: [
          block("slot-7", 1200, ["q800", "q1000", "q1200"], "in_progress", 7),
        ],
        answeredQuestionIds: new Set(["q800"]),
      }),
    );
    const resumed = plan.find((quiz) => quiz.blockId === "slot-7");
    expect(resumed?.state).toBe("in_progress");
    expect(resumed?.pendingQuestionIds).toEqual(["q1000", "q1200"]);
  });

  it("treats an unfinished block without open questions as finished", () => {
    const plan = planQuizzes(
      input({
        blocks: [block("slot-7", 1200, ["q1000"], "in_progress", 7)],
        answeredQuestionIds: new Set(["q1000"]),
      }),
    );
    expect(plan.find((quiz) => quiz.blockId === "slot-7")?.state).toBe(
      "finished",
    );
  });

  it("keeps new quizzes 10 minutes away from stored blocks", () => {
    const plan = planQuizzes(
      input({
        frequency: { mode: "interval", minutes: 10 },
        blocks: [block("slot-x", 1500, ["q1400"], "finished")],
        answeredQuestionIds: new Set(["q1400"]),
      }),
    );
    const planned = times(plan);
    expect(planned).toContain(1500);
    for (let i = 1; i < planned.length; i += 1) {
      expect(planned[i]! - planned[i - 1]!).toBeGreaterThanOrEqual(600);
    }
  });

  it("does not reuse the slot of a stored block", () => {
    const plan = planQuizzes(
      input({
        blocks: [block("slot-7", 1200, ["q1200"], "finished", 7)],
        answeredQuestionIds: new Set(["q1200"]),
      }),
    );
    expect(plan.filter((quiz) => quiz.breakSlotId === 7)).toHaveLength(1);
  });
});

describe("quizCrossed and nextQuizAfter", () => {
  const plan = planQuizzes(input());

  it("finds a quiz whose pause point lies in (from, to]", () => {
    expect(quizCrossed(plan, 1199.8, 1200)?.timeSec).toBe(1200);
    expect(quizCrossed(plan, 1199.5, 1200.2)?.timeSec).toBe(1200);
  });

  it("ignores a pause point the step started on or has not reached", () => {
    expect(quizCrossed(plan, 1200, 1200.3)).toBeNull();
    expect(quizCrossed(plan, 1199, 1199.9)).toBeNull();
  });

  it("ignores finished blocks", () => {
    const withFinished = planQuizzes(
      input({
        blocks: [block("slot-7", 1200, ["q1200"], "finished", 7)],
        answeredQuestionIds: new Set(["q1200"]),
      }),
    );
    expect(quizCrossed(withFinished, 1199.8, 1200)).toBeNull();
  });

  it("names the next quiz after a position", () => {
    expect(nextQuizAfter(plan, 0)?.timeSec).toBe(1200);
    expect(nextQuizAfter(plan, 1200)?.timeSec).toBe(2400);
    expect(nextQuizAfter(plan, 3600)).toBeNull();
  });
});
