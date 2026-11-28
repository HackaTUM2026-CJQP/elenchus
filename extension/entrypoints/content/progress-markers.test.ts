import { describe, expect, it } from "vitest";

import { markerPositions } from "./progress-markers";
import type { QuizMarker } from "./store";

describe("markerPositions", () => {
  it("places each quiz at its share of the video", () => {
    expect(
      markerPositions(
        [
          { atSec: 600, state: "correct" },
          { atSec: 1800, state: "upcoming" },
        ],
        2400,
      ),
    ).toEqual([
      { leftPercent: 25, state: "correct" },
      { leftPercent: 75, state: "upcoming" },
    ]);
  });

  it("keeps a quiz at the very end of the video", () => {
    expect(markerPositions([{ atSec: 2400, state: "upcoming" }], 2400)).toEqual(
      [{ leftPercent: 100, state: "upcoming" }],
    );
  });

  it("puts a quiz slightly past the reported duration at the end", () => {
    // PlaybackTracker.ended still opens it when the video ends.
    expect(
      markerPositions([{ atSec: 2401.5, state: "upcoming" }], 2400),
    ).toEqual([{ leftPercent: 100, state: "upcoming" }]);
  });

  it("leaves out quizzes outside the video", () => {
    // Before a cut-off start (negative player time) or past the end.
    expect(
      markerPositions(
        [
          { atSec: -30, state: "correct" },
          { atSec: 1200, state: "upcoming" },
          { atSec: 2500, state: "upcoming" },
        ],
        2400,
      ),
    ).toEqual([{ leftPercent: 50, state: "upcoming" }]);
  });

  it("shows nothing while the duration is unknown", () => {
    const markers: QuizMarker[] = [{ atSec: 600, state: "upcoming" }];
    expect(markerPositions(markers, Number.NaN)).toEqual([]);
    expect(markerPositions(markers, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(markerPositions(markers, 0)).toEqual([]);
  });
});
