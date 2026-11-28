import { describe, expect, it } from "vitest";

import {
  COURSE_NOT_ENABLED_STATUS,
  isStillProcessing,
  loadFailurePhase,
  phaseFromQuizData,
} from "./lecture-status";

describe("loadFailurePhase", () => {
  it("treats 403 as a course whose lecturer hasn't enabled quizzes", () => {
    expect(COURSE_NOT_ENABLED_STATUS).toBe(403);
    expect(loadFailurePhase(403)).toBe("course_not_enabled");
  });

  it("treats other refusals as a failed lecture", () => {
    expect(loadFailurePhase(400)).toBe("failed");
    expect(loadFailurePhase(404)).toBe("failed");
    expect(loadFailurePhase(422)).toBe("failed");
  });

  it("treats server errors and no answer as offline (worth retrying)", () => {
    expect(loadFailurePhase(undefined)).toBe("offline");
    expect(loadFailurePhase(500)).toBe("offline");
    expect(loadFailurePhase(502)).toBe("offline");
  });
});

describe("phaseFromQuizData", () => {
  const question = {} as never;

  it("maps the processing states", () => {
    expect(phaseFromQuizData({ status: "pending", questions: [] })).toBe(
      "processing",
    );
    expect(
      phaseFromQuizData({ status: "processing_first_chunk", questions: [] }),
    ).toBe("processing");
    expect(
      phaseFromQuizData({ status: "first_chunk_ready", questions: [] }),
    ).toBe("processing");
    expect(
      phaseFromQuizData({ status: "first_chunk_ready", questions: [question] }),
    ).toBe("ready");
  });

  it("maps the final states", () => {
    expect(phaseFromQuizData({ status: "completed", questions: [] })).toBe(
      "no_questions",
    );
    expect(
      phaseFromQuizData({ status: "completed", questions: [question] }),
    ).toBe("ready");
    expect(phaseFromQuizData({ status: "failed", questions: [] })).toBe(
      "failed",
    );
  });
});

describe("isStillProcessing", () => {
  it("is true only while the backend works on the lecture", () => {
    expect(isStillProcessing("pending")).toBe(true);
    expect(isStillProcessing("first_chunk_ready")).toBe(true);
    expect(isStillProcessing("completed")).toBe(false);
    expect(isStillProcessing("failed")).toBe(false);
  });
});
