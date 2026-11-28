/**
 * Tells natural playback apart from seeking, so a quiz only pauses the video
 * when the student actually watches across its pause point.
 *
 * The content script feeds it the player's `timeupdate`, `seeking` and
 * `ratechange` events; it answers with the step the playback just made, or
 * null when the step was a jump (a seek, a scrub, a rewatch). Pure and free
 * of DOM access, so the rules can be unit tested.
 */

/** Browsers fire `timeupdate` every 15–250 ms (up to about a second in
 * background tabs); a longer step at the current playback rate is a jump. */
export const MAX_NATURAL_STEP_SEC = 3;

/** After a seek, a pause point this close ahead of where the seek landed
 * doesn't stop the video: the student chose that position. */
export const SEEK_GRACE_SEC = 1;

export interface PlaybackStep {
  /** Player seconds, exclusive. */
  fromSec: number;
  /** Player seconds, inclusive. */
  toSec: number;
}

export class PlaybackTracker {
  private lastSec: number | null = null;
  private seeking = false;
  private seekLandedSec: number | null = null;
  private rate = 1;

  /** The player started seeking: the next time update is a new baseline. */
  markSeek(): void {
    this.seeking = true;
  }

  setPlaybackRate(rate: number): void {
    this.rate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  }

  /** Forgets the position, e.g. when the player element changed. */
  reset(): void {
    this.lastSec = null;
    this.seeking = false;
    this.seekLandedSec = null;
  }

  /** The last known player position. */
  get positionSec(): number | null {
    return this.lastSec;
  }

  /**
   * Feeds the player's current time. Returns the step since the previous
   * update when it was natural playback, else null.
   */
  update(currentSec: number): PlaybackStep | null {
    if (!Number.isFinite(currentSec)) {
      return null;
    }
    const last = this.lastSec;
    this.lastSec = currentSec;
    if (this.seeking || last === null) {
      if (this.seeking) {
        this.seekLandedSec = currentSec;
      }
      this.seeking = false;
      return null;
    }
    const delta = currentSec - last;
    if (delta <= 0 || delta > MAX_NATURAL_STEP_SEC * Math.max(1, this.rate)) {
      // Backwards or a jump that no `seeking` event announced.
      this.seekLandedSec = currentSec;
      return null;
    }
    const landed = this.seekLandedSec;
    if (landed !== null && currentSec - landed >= SEEK_GRACE_SEC) {
      this.seekLandedSec = null;
    }
    const fromSec =
      landed !== null ? Math.max(last, landed + SEEK_GRACE_SEC) : last;
    return fromSec < currentSec ? { fromSec, toSec: currentSec } : null;
  }

  /**
   * The playback reached the end (`ended`): the step from the last position
   * to the end, if the student was watching naturally up to there.
   */
  ended(durationSec: number): PlaybackStep | null {
    const last = this.lastSec;
    if (last === null || this.seeking || !Number.isFinite(durationSec)) {
      return null;
    }
    if (durationSec - last > MAX_NATURAL_STEP_SEC * Math.max(1, this.rate)) {
      return null;
    }
    this.lastSec = durationSec;
    // Pause points slightly past the reported duration still count.
    return { fromSec: last, toSec: durationSec + MAX_NATURAL_STEP_SEC };
  }
}
