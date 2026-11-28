import { useCallback, useEffect, useRef, useState } from "react";

import type { LectureStatusSnapshot } from "@/lib/lecture-status";
import { sendTabMessage } from "@/lib/tab-messaging";
import {
  isTumLiveUrl,
  parseRecordingUrl,
  type RecordingRef,
} from "@/lib/tum-live";

/** What the popup knows about the active tab. */
export type ActiveTabState =
  | { kind: "loading" }
  /** Not a TUM Live page. */
  | { kind: "other_site" }
  /** A TUM Live page that isn't a recording. */
  | { kind: "tum_live_page"; tabId: number }
  /** A recording whose page doesn't run the content script yet (it was open
   * before the extension was installed or updated). */
  | { kind: "needs_reload"; tabId: number; recording: RecordingRef }
  | { kind: "lecture"; tabId: number; lecture: LectureStatusSnapshot };

/** How often the popup asks the page again while it is open, so the score
 * and processing status stay live. */
const REFRESH_INTERVAL_MS = 2000;

async function readActiveTab(): Promise<ActiveTabState> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) {
    return { kind: "other_site" };
  }
  const url = tab.url || tab.pendingUrl;
  if (!url || !isTumLiveUrl(url)) {
    return { kind: "other_site" };
  }
  const result = await sendTabMessage(tab.id, { type: "getLectureStatus" });
  if (result.ok) {
    return result.data.kind === "recording"
      ? { kind: "lecture", tabId: tab.id, lecture: result.data.lecture }
      : { kind: "tum_live_page", tabId: tab.id };
  }
  const recording = parseRecordingUrl(url);
  return recording
    ? { kind: "needs_reload", tabId: tab.id, recording }
    : { kind: "tum_live_page", tabId: tab.id };
}

/** The active tab's lecture, refreshed while the popup is open. */
export function useActiveTab(): {
  state: ActiveTabState;
  refresh: () => void;
} {
  const [state, setState] = useState<ActiveTabState>({ kind: "loading" });
  const inFlight = useRef(false);

  const refresh = useCallback(() => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    readActiveTab()
      .then(setState, (error: unknown) => {
        console.error("Could not read the active tab:", error);
        setState({ kind: "other_site" });
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { state, refresh };
}
