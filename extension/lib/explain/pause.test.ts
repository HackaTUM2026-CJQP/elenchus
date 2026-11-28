import { describe, expect, it } from "vitest";

import { canExplainPause, isSameSpot, type PauseContext } from "./pause";

function context(overrides: Partial<PauseContext> = {}): PauseContext {
  return {
    enabled: true,
    quizActive: false,
    summaryOpen: false,
    video: {
      paused: true,
      ended: false,
      seeking: false,
      currentTime: 600,
      duration: 5400,
    },
    ...overrides,
  };
}

function withVideo(video: Partial<NonNullable<PauseContext["video"]>>) {
  return context({ video: { ...context().video!, ...video } });
}

describe("canExplainPause", () => {
  it("offers an explanation on a manual pause", () => {
    expect(canExplainPause(context())).toBe(true);
  });

  it("stays away from quizzes, the summary and turned-off lectures", () => {
    expect(canExplainPause(context({ quizActive: true }))).toBe(false);
    expect(canExplainPause(context({ summaryOpen: true }))).toBe(false);
    expect(canExplainPause(context({ enabled: false }))).toBe(false);
    expect(canExplainPause(context({ video: null }))).toBe(false);
  });

  it("needs a paused video that isn't seeking", () => {
    expect(canExplainPause(withVideo({ paused: false }))).toBe(false);
    expect(canExplainPause(withVideo({ seeking: true }))).toBe(false);
  });

  it("not at the end or the very start of the recording", () => {
    expect(canExplainPause(withVideo({ ended: true }))).toBe(false);
    expect(canExplainPause(withVideo({ currentTime: 5399.5 }))).toBe(false);
    expect(canExplainPause(withVideo({ currentTime: 0 }))).toBe(false);
  });

  it("works while the duration is unknown", () => {
    expect(canExplainPause(withVideo({ duration: Number.NaN }))).toBe(true);
    expect(canExplainPause(withVideo({ duration: Infinity }))).toBe(true);
  });
});

describe("isSameSpot", () => {
  it("treats positions within a moment as the same pause", () => {
    expect(isSameSpot(600, 600.5)).toBe(true);
    expect(isSameSpot(600, 602)).toBe(false);
  });
});
