/**
 * Finds TUM Live's Video.js player and keeps following it.
 *
 * TUM Live is a Vue app: the `<video class="vjs-tech">` inside `.video-js`
 * appears after the page loaded, and switching the layout remounts or
 * replaces it (the split layout shows two synced players). A
 * MutationObserver re-evaluates which player is the main one: the one in
 * fullscreen, else the largest visible one. Subscribers hear about player
 * changes and the main video's media events.
 */

export interface PlayerRef {
  /** The `.video-js` element: overlays are mounted inside it so they stay
   * visible in fullscreen. */
  container: HTMLElement;
  video: HTMLVideoElement;
}

export type MediaEventName =
  | "timeupdate"
  | "seeking"
  | "seeked"
  | "play"
  | "pause"
  | "ended"
  | "ratechange"
  | "loadedmetadata"
  | "durationchange";

const MEDIA_EVENTS: readonly MediaEventName[] = [
  "timeupdate",
  "seeking",
  "seeked",
  "play",
  "pause",
  "ended",
  "ratechange",
  "loadedmetadata",
  "durationchange",
];

export interface PlayerListener {
  /** The main player changed (null: there is none on the page). */
  onPlayerChange?(player: PlayerRef | null): void;
  onMediaEvent?(name: MediaEventName, video: HTMLVideoElement): void;
  /** After every re-check of the page, also when the main player stayed the
   * same (e.g. to put back an element the page removed from it). */
  onEvaluated?(player: PlayerRef | null): void;
}

/** Re-evaluating after DOM changes waits this long for the page to settle;
 * a timer, because animation frames don't run in background tabs. */
const EVALUATE_DELAY_MS = 120;

/** A larger player only replaces the current one when it is clearly
 * larger, so equal split-view players don't flip back and forth. */
const SWITCH_AREA_RATIO = 1.2;

function visibleArea(element: HTMLElement): number {
  const rect = element.getBoundingClientRect();
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function findPlayers(): PlayerRef[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(".video-js"),
  ).flatMap((container) => {
    const video = container.querySelector<HTMLVideoElement>("video.vjs-tech");
    return video ? [{ container, video }] : [];
  });
}

export class PlayerTracker {
  private current: PlayerRef | null = null;
  private readonly listeners = new Set<PlayerListener>();
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly mediaHandlers = new Map<MediaEventName, () => void>();

  private readonly scheduleEvaluate = () => {
    if (this.timer !== null) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.evaluate();
    }, EVALUATE_DELAY_MS);
  };

  start(): void {
    if (this.observer) {
      return;
    }
    this.observer = new MutationObserver(this.scheduleEvaluate);
    this.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    document.addEventListener("fullscreenchange", this.scheduleEvaluate);
    window.addEventListener("resize", this.scheduleEvaluate);
    this.evaluate();
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    document.removeEventListener("fullscreenchange", this.scheduleEvaluate);
    window.removeEventListener("resize", this.scheduleEvaluate);
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.setCurrent(null);
    this.listeners.clear();
  }

  get player(): PlayerRef | null {
    return this.current;
  }

  subscribe(listener: PlayerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Every player on the page (two in the split layout). */
  allPlayers(): PlayerRef[] {
    return findPlayers();
  }

  /** Every video of the page's players. */
  allVideos(): HTMLVideoElement[] {
    return findPlayers().map((player) => player.video);
  }

  /** Pauses every player; returns the videos that were playing. */
  pauseAll(): HTMLVideoElement[] {
    const playing = this.allVideos().filter((video) => !video.paused);
    playing.forEach((video) => video.pause());
    return playing;
  }

  /** Starts playback of the main video (and the given others). */
  play(others: readonly HTMLVideoElement[] = []): void {
    const videos = new Set(others.filter((video) => video.isConnected));
    if (this.current) {
      videos.add(this.current.video);
    }
    for (const video of videos) {
      if (video.paused && !video.ended) {
        video.play().catch(() => undefined);
      }
    }
  }

  /** Sets the position of every player, in player seconds. */
  seek(playerSec: number): void {
    const target = Math.max(0, playerSec);
    for (const video of this.allVideos()) {
      const duration = video.duration;
      video.currentTime = Number.isFinite(duration)
        ? Math.min(target, Math.max(0, duration - 0.05))
        : target;
    }
  }

  /** Re-checks which player is the main one now. */
  evaluate(): void {
    const players = findPlayers();
    const fullscreen = document.fullscreenElement;
    const inFullscreen = fullscreen
      ? players.find(
          (player) =>
            player.container === fullscreen ||
            fullscreen.contains(player.container),
        )
      : undefined;
    let next: PlayerRef | null = inFullscreen ?? null;
    if (!next && players.length > 0) {
      const ranked = players
        .map((player) => ({ player, area: visibleArea(player.container) }))
        .sort((a, b) => b.area - a.area);
      const best = ranked[0]!;
      const current = this.current
        ? ranked.find(
            (entry) =>
              entry.player.container === this.current!.container &&
              entry.player.video === this.current!.video,
          )
        : undefined;
      next =
        current && current.area * SWITCH_AREA_RATIO >= best.area
          ? current.player
          : best.player;
    }
    this.setCurrent(next);
    this.listeners.forEach((listener) => listener.onEvaluated?.(next));
  }

  private setCurrent(next: PlayerRef | null): void {
    const previous = this.current;
    if (
      previous?.container === next?.container &&
      previous?.video === next?.video
    ) {
      return;
    }
    if (previous) {
      for (const [name, handler] of this.mediaHandlers) {
        previous.video.removeEventListener(name, handler);
      }
      this.mediaHandlers.clear();
    }
    this.current = next;
    if (next) {
      for (const name of MEDIA_EVENTS) {
        const handler = () => {
          this.listeners.forEach((listener) =>
            listener.onMediaEvent?.(name, next.video),
          );
        };
        this.mediaHandlers.set(name, handler);
        next.video.addEventListener(name, handler);
      }
    }
    this.listeners.forEach((listener) => listener.onPlayerChange?.(next));
  }
}
