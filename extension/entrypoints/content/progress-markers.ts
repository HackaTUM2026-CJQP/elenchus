/**
 * Marks the lecture's quizzes on TUM Live's progress bar (issue #48), so a
 * student sees where the video will stop and how the quizzes went: a short
 * stretch of the bar, blue for a quiz that is still ahead, green for one done
 * without mistakes, orange for one with mistakes and faint for one that was
 * only skipped.
 *
 * The marks live in a layer inside every player's `.vjs-progress-holder`
 * (next to TUM Live's own `.watch-seekbar-overlay`), so they follow the bar
 * as it grows on hover, fades with the controls and goes fullscreen with the
 * player. The layer takes no clicks: seeking works as before. It sits outside
 * our shadow root, so it is styled inline.
 */
import { MAX_NATURAL_STEP_SEC } from "@/lib/quiz/playback";

import type { PlayerTracker } from "./player";
import type { ContentState, QuizMarker, QuizMarkerState, Store } from "./store";

/** Marks our layer; its value is what the layer shows, so an unchanged
 * layer is left alone (changing it would wake the player tracker's
 * MutationObserver again). */
const LAYER_ATTRIBUTE = "data-tumlive-active-recall-markers";

const MARKER_WIDTH_PX = 10;
/** How far a mark reaches above and below the bar, so it stands out from
 * the thin (3px) bar. */
const MARKER_OVERHANG_PX = 2;
const MARKER_COLORS: Readonly<Record<QuizMarkerState, string>> = {
  // The quiz's TUM blue (dark-mode shade: the bar sits on the video's dark
  // bottom edge).
  upcoming: "#5e94d4",
  correct: "#22c55e",
  // TUM orange, the quiz's colour for a wrong answer.
  mistakes: "#e37222",
  skipped: "rgba(255, 255, 255, 0.45)",
};

export interface MarkerPosition {
  /** Centre of the mark, in percent of the bar. */
  leftPercent: number;
  state: QuizMarkerState;
}

/** Where the marks go on the bar of a video that is `durationSec` long;
 * none while the duration is unknown. Quizzes before a cut-off start are left
 * out; one slightly past the reported duration still pauses the video at its
 * end (`PlaybackTracker.ended`), so it goes at the end of the bar. */
export function markerPositions(
  markers: readonly QuizMarker[],
  durationSec: number,
): MarkerPosition[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  return markers
    .filter(
      (marker) =>
        marker.atSec >= 0 && marker.atSec <= durationSec + MAX_NATURAL_STEP_SEC,
    )
    .map((marker) => ({
      leftPercent: (Math.min(marker.atSec, durationSec) / durationSec) * 100,
      state: marker.state,
    }));
}

function signatureOf(positions: readonly MarkerPosition[]): string {
  return positions
    .map((p) => `${p.leftPercent.toFixed(3)}:${p.state}`)
    .join(" ");
}

function createMark(position: MarkerPosition): HTMLElement {
  const mark = document.createElement("div");
  mark.style.cssText = [
    "position: absolute",
    `top: -${MARKER_OVERHANG_PX}px`,
    `height: calc(100% + ${2 * MARKER_OVERHANG_PX}px)`,
    `width: ${MARKER_WIDTH_PX}px`,
    "border-radius: 2px",
    `left: ${position.leftPercent.toFixed(3)}%`,
    "transform: translateX(-50%)",
    `background: ${MARKER_COLORS[position.state]}`,
  ].join("; ");
  return mark;
}

/** Brings one progress holder's layer up to date, touching the page only
 * when something changed. */
function renderInto(
  holder: HTMLElement,
  positions: readonly MarkerPosition[],
): void {
  const existing = holder.querySelector<HTMLElement>(
    `:scope > [${LAYER_ATTRIBUTE}]`,
  );
  if (positions.length === 0) {
    existing?.remove();
    return;
  }
  const signature = signatureOf(positions);
  if (existing?.getAttribute(LAYER_ATTRIBUTE) === signature) {
    return;
  }
  const layer = existing ?? document.createElement("div");
  layer.setAttribute(LAYER_ATTRIBUTE, signature);
  layer.setAttribute("aria-hidden", "true");
  // No z-index: above the played and loaded parts of the bar, below the
  // playhead and the hover line (both z-index 1 in Video.js).
  layer.style.cssText =
    "position: absolute; inset: 0; pointer-events: none; overflow: visible;";
  layer.replaceChildren(...positions.map(createMark));
  if (!existing) {
    holder.append(layer);
  }
}

/**
 * Keeps the marks on every player's progress bar in step with
 * `quizMarkers`. Returns a function that removes them again.
 */
export function startProgressMarkers(
  store: Store<ContentState>,
  tracker: PlayerTracker,
): () => void {
  const render = () => {
    const { quizMarkers } = store.get();
    for (const { container, video } of tracker.allPlayers()) {
      const holder = container.querySelector<HTMLElement>(
        ".vjs-progress-control .vjs-progress-holder",
      );
      if (holder) {
        renderInto(holder, markerPositions(quizMarkers, video.duration));
      }
    }
  };
  const unsubscribeStore = store.subscribe(render);
  // Re-checks after page changes put the layer back into a rebuilt bar.
  const unsubscribeTracker = tracker.subscribe({
    onEvaluated: render,
    onMediaEvent: (name) => {
      if (name === "loadedmetadata" || name === "durationchange") {
        render();
      }
    },
  });
  render();
  return () => {
    unsubscribeStore();
    unsubscribeTracker();
    document
      .querySelectorAll(`[${LAYER_ATTRIBUTE}]`)
      .forEach((layer) => layer.remove());
  };
}
