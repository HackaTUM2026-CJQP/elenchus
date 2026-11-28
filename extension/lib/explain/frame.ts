/**
 * Captures the paused video frame as a JPEG for the explanation, so the AI
 * sees the slide or the board the student is looking at.
 *
 * TUM Live streams HLS from other hosts. When the browser treats the video
 * as cross-origin, drawing it taints the canvas and reading the canvas
 * throws a `SecurityError`: the explanation is then requested without a
 * frame. Nothing is stored; the frame only goes to our backend with the
 * request.
 */

/** Wider frames are scaled down: enough to read a slide, small enough to
 * send quickly. */
export const MAX_FRAME_WIDTH = 1280;
export const MAX_FRAME_HEIGHT = 1280;
export const JPEG_QUALITY = 0.82;
/** The backend accepts frames up to 4 MB; base64 adds a third. */
export const MAX_FRAME_DATA_URL_CHARS = Math.floor(((4 * 1024 * 1024) / 3) * 4);

/** `HTMLMediaElement.HAVE_CURRENT_DATA`. */
const HAVE_CURRENT_DATA = 2;

/** The size to draw a `width` x `height` frame at, keeping its aspect
 * ratio within the maximum; null for an empty frame. */
export function frameSize(
  width: number,
  height: number,
  maxWidth = MAX_FRAME_WIDTH,
  maxHeight = MAX_FRAME_HEIGHT,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** What {@link captureVideoFrame} needs of a video element. */
export type FrameSource = Pick<
  HTMLVideoElement,
  "videoWidth" | "videoHeight" | "readyState"
> &
  CanvasImageSource;

/** What {@link captureVideoFrame} needs of a canvas. */
export interface FrameCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): Pick<CanvasRenderingContext2D, "drawImage"> | null;
  toDataURL(type: string, quality: number): string;
}

function createCanvas(): FrameCanvas {
  return document.createElement("canvas") as unknown as FrameCanvas;
}

/**
 * The current frame of `video` as a `data:image/jpeg;base64,...` URL, or
 * null when there is no frame yet, the browser refuses to read it (tainted
 * canvas) or it is too large to send.
 */
export function captureVideoFrame(
  video: FrameSource,
  makeCanvas: () => FrameCanvas = createCanvas,
): string | null {
  if (video.readyState < HAVE_CURRENT_DATA) {
    return null;
  }
  const size = frameSize(video.videoWidth, video.videoHeight);
  if (!size) {
    return null;
  }
  try {
    const canvas = makeCanvas();
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }
    context.drawImage(video, 0, 0, size.width, size.height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    if (
      !dataUrl.startsWith("data:image/jpeg;base64,") ||
      dataUrl.length > MAX_FRAME_DATA_URL_CHARS
    ) {
      return null;
    }
    return dataUrl;
  } catch {
    // SecurityError: the cross-origin video tainted the canvas.
    return null;
  }
}
