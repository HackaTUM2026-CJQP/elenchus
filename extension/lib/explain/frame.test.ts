import { describe, expect, it } from "vitest";

import {
  captureVideoFrame,
  frameSize,
  JPEG_QUALITY,
  MAX_FRAME_DATA_URL_CHARS,
  type FrameCanvas,
  type FrameSource,
} from "./frame";

function fakeVideo(overrides: Partial<FrameSource> = {}): FrameSource {
  return {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 4,
    ...overrides,
  } as FrameSource;
}

function fakeCanvas(toDataURL: FrameCanvas["toDataURL"]) {
  const draws: number[][] = [];
  const canvas: FrameCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: ((_: unknown, ...args: number[]) => {
        draws.push(args);
      }) as CanvasRenderingContext2D["drawImage"],
    }),
    toDataURL,
  };
  return { canvas, draws };
}

describe("frameSize", () => {
  it("scales large frames down, keeping the aspect ratio", () => {
    expect(frameSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(frameSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
  });

  it("keeps small frames as they are", () => {
    expect(frameSize(640, 360)).toEqual({ width: 640, height: 360 });
  });

  it("rejects empty frames", () => {
    expect(frameSize(0, 720)).toBeNull();
    expect(frameSize(Number.NaN, 720)).toBeNull();
  });
});

describe("captureVideoFrame", () => {
  it("returns a scaled JPEG data URL", () => {
    const calls: [string, number][] = [];
    const { canvas, draws } = fakeCanvas((type, quality) => {
      calls.push([type, quality]);
      return "data:image/jpeg;base64,/9j/AA==";
    });
    expect(captureVideoFrame(fakeVideo(), () => canvas)).toBe(
      "data:image/jpeg;base64,/9j/AA==",
    );
    expect([canvas.width, canvas.height]).toEqual([1280, 720]);
    expect(draws).toEqual([[0, 0, 1280, 720]]);
    expect(calls).toEqual([["image/jpeg", JPEG_QUALITY]]);
  });

  it("gives up when the cross-origin video tainted the canvas", () => {
    const { canvas } = fakeCanvas(() => {
      throw new DOMException(
        "Tainted canvases may not be exported.",
        "SecurityError",
      );
    });
    expect(captureVideoFrame(fakeVideo(), () => canvas)).toBeNull();
  });

  it("needs a decoded frame", () => {
    const { canvas } = fakeCanvas(() => "data:image/jpeg;base64,AA==");
    expect(
      captureVideoFrame(fakeVideo({ readyState: 1 }), () => canvas),
    ).toBeNull();
    expect(
      captureVideoFrame(fakeVideo({ videoWidth: 0 }), () => canvas),
    ).toBeNull();
  });

  it("drops frames that aren't JPEG or are too large", () => {
    const png = fakeCanvas(() => "data:image/png;base64,iVBO");
    expect(captureVideoFrame(fakeVideo(), () => png.canvas)).toBeNull();
    const huge = fakeCanvas(
      () => `data:image/jpeg;base64,${"A".repeat(MAX_FRAME_DATA_URL_CHARS)}`,
    );
    expect(captureVideoFrame(fakeVideo(), () => huge.canvas)).toBeNull();
  });
});
