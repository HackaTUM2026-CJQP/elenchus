import { describe, expect, it } from "vitest";

import { PlaybackTracker, SEEK_GRACE_SEC } from "./playback";

/** Feeds time updates and returns the last step. */
function play(tracker: PlaybackTracker, ...times: number[]) {
  let step = null;
  for (const time of times) {
    step = tracker.update(time);
  }
  return step;
}

describe("PlaybackTracker", () => {
  it("uses the first update as the baseline", () => {
    const tracker = new PlaybackTracker();
    expect(tracker.update(10)).toBeNull();
    expect(tracker.update(10.25)).toEqual({ fromSec: 10, toSec: 10.25 });
  });

  it("reports small forward steps as natural playback", () => {
    const tracker = new PlaybackTracker();
    expect(play(tracker, 100, 100.25, 100.5)).toEqual({
      fromSec: 100.25,
      toSec: 100.5,
    });
  });

  it("treats a seek as a jump", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100, 100.25);
    tracker.markSeek();
    expect(tracker.update(1200.5)).toBeNull();
  });

  it("treats a large step without a seeking event as a jump", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100, 100.25);
    expect(tracker.update(400)).toBeNull();
  });

  it("treats a step backwards as a jump", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100, 100.25);
    expect(tracker.update(50)).toBeNull();
    // Where the jump landed starts a short grace period, like a seek.
    expect(tracker.update(50.25)).toBeNull();
    expect(tracker.update(51.25)).toEqual({ fromSec: 51, toSec: 51.25 });
  });

  it("allows larger steps at higher playback rates", () => {
    const tracker = new PlaybackTracker();
    tracker.setPlaybackRate(2);
    expect(play(tracker, 100, 105)).toEqual({ fromSec: 100, toSec: 105 });
    tracker.setPlaybackRate(1);
    expect(tracker.update(110)).toBeNull();
  });

  it("ignores invalid playback rates", () => {
    const tracker = new PlaybackTracker();
    tracker.setPlaybackRate(Number.NaN);
    expect(play(tracker, 100, 103)).toEqual({ fromSec: 100, toSec: 103 });
    expect(tracker.update(110)).toBeNull();
  });

  it("does not stop right after the position a seek landed on", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100);
    tracker.markSeek();
    expect(tracker.update(1199.8)).toBeNull();
    // A pause point at 1200 lies within the grace period after the seek
    // landed at 1199.8, so no step covers it.
    const steps = [1200.05, 1200.3, 1200.6, 1201, 1201.25].map((time) =>
      tracker.update(time),
    );
    expect(steps.slice(0, 3)).toEqual([null, null, null]);
    expect(steps[3]?.fromSec).toBeCloseTo(1199.8 + SEEK_GRACE_SEC);
    expect(steps[4]).toEqual({ fromSec: 1201, toSec: 1201.25 });
    expect(
      steps.some((step) => step && step.fromSec < 1200 && step.toSec >= 1200),
    ).toBe(false);
  });

  it("returns to normal steps after the grace period", () => {
    const tracker = new PlaybackTracker();
    tracker.markSeek();
    play(tracker, 500, 500.5, 501, 501.5);
    expect(tracker.update(501.75)).toEqual({ fromSec: 501.5, toSec: 501.75 });
  });

  it("forgets the position on reset", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100, 100.25);
    tracker.reset();
    expect(tracker.positionSec).toBeNull();
    expect(tracker.update(100.5)).toBeNull();
  });

  it("ignores non-finite times", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100);
    expect(tracker.update(Number.NaN)).toBeNull();
    expect(tracker.update(100.25)).toEqual({ fromSec: 100, toSec: 100.25 });
  });

  it("reports the last step when the video ends after natural playback", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 7798, 7798.5);
    const step = tracker.ended(7799);
    expect(step?.fromSec).toBe(7798.5);
    expect(step?.toSec).toBeGreaterThanOrEqual(7799);
  });

  it("reports nothing when the end was reached by a seek", () => {
    const tracker = new PlaybackTracker();
    play(tracker, 100, 100.25);
    expect(tracker.ended(7799)).toBeNull();
    tracker.markSeek();
    expect(tracker.ended(7799)).toBeNull();
  });
});
