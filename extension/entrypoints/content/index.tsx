/**
 * The content script on TUM Live. On a recording page (`/w/<slug>/<id>`) it
 * follows the Video.js player, loads the lecture's quizzes through the
 * background script and shows the quiz UI inside the player. TUM Live is a
 * single-page app, so it sets itself up again on every page change.
 */
import "@/assets/globals.css";

import { createRoot, type Root } from "react-dom/client";

import { registerPageFont } from "@/lib/font";
import { listenForTabMessages } from "@/lib/tab-messaging";
import {
  parseRecordingUrl,
  TUM_LIVE_MATCHES,
  type RecordingRef,
} from "@/lib/tum-live";

import { App } from "./App";
import { createExplainFeature } from "./explain/feature";
import { installKeyboardGuard } from "./keyboard-guard";
import { LectureController } from "./lecture-controller";
import { PlayerTracker, type PlayerRef } from "./player";
import { startProgressMarkers } from "./progress-markers";
import {
  createStore,
  initialContentState,
  type ContentActions,
  type ContentState,
} from "./store";

/** Events that must not reach Video.js or TUM Live from our overlays: its
 * hotkeys, click-to-play, double-click fullscreen and wheel handling. */
const ISOLATED_EVENTS = [
  "keydown",
  "keyup",
  "keypress",
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "mousedown",
  "mouseup",
  "mousemove",
  "pointerdown",
  "pointerup",
  "pointermove",
  "touchstart",
  "touchmove",
  "touchend",
  "wheel",
];

/** The shadow host covers the player; only our cards take clicks. */
const HOST_CSS = `
:host {
  position: absolute !important;
  inset: 0 !important;
  display: block !important;
  overflow: hidden !important;
  pointer-events: none !important;
  z-index: 2147483000 !important;
}
`;

interface RecordingPage {
  ref: RecordingRef;
  controller: LectureController;
  dispose(): void;
}

function isSameRecording(a: RecordingRef, b: RecordingRef): boolean {
  return a.courseSlug === b.courseSlug && a.tumStreamId === b.tumStreamId;
}

function isDarkPage(): boolean {
  return document.documentElement.classList.contains("dark");
}

export default defineContentScript({
  matches: TUM_LIVE_MATCHES,
  cssInjectionMode: "ui",

  async main(ctx) {
    registerPageFont();
    const store = createStore<ContentState>({
      ...initialContentState,
      dark: isDarkPage(),
    });
    let page: RecordingPage | null = null;
    // "Explain what just happened" on a manual pause.
    const explain = createExplainFeature(store);

    // The UI's buttons call the controller of the current recording.
    const actions: ContentActions = {
      answer: (displayIndex) => page?.controller.answer(displayIndex),
      next: () => page?.controller.next(),
      rewatch: () => page?.controller.rewatch(),
      backToQuiz: () => page?.controller.backToQuiz(),
      skip: () => page?.controller.skip(),
      continueWatching: () => page?.controller.continueWatching(),
      closeSummary: () => page?.controller.closeSummary(),
      seekToRecording: (recordingSec) =>
        page?.controller.seekToRecording(recordingSec),
      rewatchFromSummary: (recordingSec) =>
        page?.controller.rewatchFromSummary(recordingSec),
      backToSummary: () => page?.controller.backToSummary(),
      submitFeedback: (questionId, feedback) =>
        page?.controller.submitFeedback(questionId, feedback),
      clearFeedback: (questionId) => page?.controller.clearFeedback(questionId),
      resetProgress: async () => {
        await page?.controller.resetProgress();
      },
      watchFromStart: () => page?.controller.watchFromStart(),
    };

    let currentPlayer: PlayerRef | null = null;
    const ui = await createShadowRootUi<Root>(ctx, {
      name: "tumlive-active-recall",
      position: "inline",
      anchor: () => currentPlayer?.container ?? null,
      append: "last",
      css: HOST_CSS,
      isolateEvents: ISOLATED_EVENTS,
      onMount(container) {
        const root = createRoot(container);
        root.render(
          <>
            <App store={store} actions={actions} />
            {explain.element}
          </>,
        );
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    let uiMounted = false;

    /** Keeps the UI inside the main player's `.video-js` element, so it
     * stays visible in fullscreen and follows layout changes. */
    const attachUi = (player: PlayerRef | null) => {
      currentPlayer = player;
      if (!player || ctx.isInvalid) {
        ui.shadowHost.remove();
        return;
      }
      if (!uiMounted) {
        ui.mount();
        uiMounted = true;
      } else if (ui.shadowHost.parentElement !== player.container) {
        player.container.append(ui.shadowHost);
      }
    };

    const openRecording = (ref: RecordingRef): RecordingPage => {
      const tracker = new PlayerTracker();
      const controller = new LectureController(ref, store, tracker);
      tracker.subscribe({ onEvaluated: attachUi });
      void controller.start().catch((error: unknown) => {
        console.error("Could not set up the lecture:", error);
      });
      const stopExplain = explain.attach(ref, tracker);
      // Where the quizzes are, on TUM Live's progress bar.
      const stopMarkers = startProgressMarkers(store, tracker);
      tracker.start();
      return {
        ref,
        controller,
        dispose() {
          stopExplain();
          stopMarkers();
          controller.dispose();
          tracker.stop();
          attachUi(null);
        },
      };
    };

    const syncWithLocation = (url: string | URL = location.href) => {
      if (ctx.isInvalid) {
        return;
      }
      const ref = parseRecordingUrl(url);
      if (page && ref && isSameRecording(page.ref, ref)) {
        return;
      }
      page?.dispose();
      page = ref ? openRecording(ref) : null;
    };

    // WXT fires this from the Navigation API's `navigate` event, before
    // `location` changes, so the new URL comes from the event. Downloads
    // (the summary's `blob:` export links) fire it too but stay on the page.
    ctx.addEventListener(window, "wxt:locationchange", (event) => {
      if (
        event.newUrl.protocol === "https:" ||
        event.newUrl.protocol === "http:"
      ) {
        syncWithLocation(event.newUrl);
      }
    });

    const darkObserver = new MutationObserver(() => {
      const dark = isDarkPage();
      if (store.get().dark !== dark) {
        store.set({ dark });
      }
    });
    darkObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const removeKeyboardGuard = installKeyboardGuard({
      isActive: () => page?.controller.ownsKeyboard ?? false,
      uiHost: () => ui.shadowHost,
      onEnter: () => page?.controller.handleEnterKey(),
      onEscape: () => page?.controller.handleEscapeKey(),
    });

    const stopTabMessages = listenForTabMessages({
      getLectureStatus: () =>
        page
          ? { kind: "recording", lecture: page.controller.snapshot() }
          : { kind: "no_recording" },
      openLectureSummary: () => ({
        opened: page?.controller.openSummary() ?? false,
      }),
      // Only the lecture the popup showed: the tab may have moved on since.
      resetQuizProgress: async ({ tumStreamId }) => {
        if (!page || page.controller.tumStreamId !== tumStreamId) {
          return { reset: false };
        }
        await page.controller.resetProgress();
        return { reset: true };
      },
    });

    ctx.onInvalidated(() => {
      page?.dispose();
      page = null;
      darkObserver.disconnect();
      removeKeyboardGuard();
      stopTabMessages();
    });

    syncWithLocation();
  },
});
