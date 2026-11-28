import { describe, expect, it } from "vitest";

import { markerPositions } from "./progress-markers";

describe("markerPositions", () => {
  it("places each quiz at its share of the video", () => {
    expect(
      markerPositions(
        [
          { atSec: 600, upcoming: false },
          { atSec: 1800, upcoming: true },
        ],
        2400,
      ),
    ).toEqual([
      { leftPercent: 25, upcoming: false },
      { leftPercent: 75, upcoming: true },
    ]);
  });

  it("keeps a quiz at the very end of the video", () => {
    expect(markerPositions([{ atSec: 2400, upcoming: true }], 2400)).toEqual([
      { leftPercent: 100, upcoming: true },
    ]);
  });

  it("puts a quiz slightly past the reported duration at the end", () => {
    // PlaybackTracker.ended still opens it when the video ends.
    expect(markerPositions([{ atSec: 2401.5, upcoming: true }], 2400)).toEqual([
      { leftPercent: 100, upcoming: true },
    ]);
  });

  it("leaves out quizzes outside the video", () => {
    // Before a cut-off start (negative player time) or past the end.
    expect(
      markerPositions(
        [
          { atSec: -30, upcoming: false },
          { atSec: 1200, upcoming: true },
          { atSec: 2500, upcoming: true },
        ],
        2400,
      ),
    ).toEqual([{ leftPercent: 50, upcoming: true }]);
  });

  it("shows nothing while the duration is unknown", () => {
    const markers = [{ atSec: 600, upcoming: true }];
    expect(markerPositions(markers, Number.NaN)).toEqual([]);
    expect(markerPositions(markers, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(markerPositions(markers, 0)).toEqual([]);
  });
});
