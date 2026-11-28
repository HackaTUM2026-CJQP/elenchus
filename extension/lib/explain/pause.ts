/**
 * When the "Explain what just happened" pill may appear: the student paused
 * the video themselves, not the extension for a quiz, not at the end of the
 * recording (the lecture summary's moment) and not while scrubbing.
 */

/** Video.js pauses while the student drags the progress bar and plays
 * again on release: the pill waits this long so it doesn't flash. */
export const PILL_SHOW_DELAY_MS = 350;

/** A pause this close to the end counts as the end of the recording. */
export const END_MARGIN_SEC = 1;

/** Two pauses this close together are the same spot: the conversation of
 * the first one is shown again. */
export const SAME_SPOT_SEC = 0.75;

export interface PauseContext {
  /** Quizzes and explanations are on for this lecture. */
  enabled: boolean;
  /** A quiz is on screen or waits behind "Back to Quiz". */
  quizActive: boolean;
  summaryOpen: boolean;
  video: {
    paused: boolean;
    ended: boolean;
    seeking: boolean;
    currentTime: number;
    duration: number;
  } | null;
}

/** Whether the paused video may offer an explanation now. */
export function canExplainPause(context: PauseContext): boolean {
  const { video } = context;
  if (
    !context.enabled ||
    context.quizActive ||
    context.summaryOpen ||
    !video ||
    !video.paused ||
    video.ended ||
    video.seeking
  ) {
    return false;
  }
  if (
    Number.isFinite(video.duration) &&
    video.duration > 0 &&
    video.currentTime >= video.duration - END_MARGIN_SEC
  ) {
    return false;
  }
  return Number.isFinite(video.currentTime) && video.currentTime > 0;
}

/** Whether a conversation started at `anchorSec` belongs to a pause at
 * `positionSec` (both in player seconds). */
export function isSameSpot(anchorSec: number, positionSec: number): boolean {
  return Math.abs(anchorSec - positionSec) <= SAME_SPOT_SEC;
}
