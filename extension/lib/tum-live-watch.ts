/**
 * TUM Live's watch endpoint, read by the content script on the recording
 * page (`GET /api/v2/streams/{slug}/{streamId}/watch`, same origin, with the
 * student's own session so private recordings work too).
 *
 * Only what the extension needs is kept. Each view's signed `playlistUrl`
 * (a token with the student's TUM Live user ID, valid for 7 hours) is kept
 * in memory only, for the ingest request: the backend needs it to download
 * a recording that requires a login, uses it only while it processes the
 * lecture and never stores or logs it. Download links, viewer and chat data
 * are dropped right here, so they can never reach the backend or storage.
 */
import type { PlaylistUrls, Silence } from "@/lib/api-client";
import { isRecord } from "@/lib/messaging";
import { isTumLivePlaylistUrl, type RecordingRef } from "@/lib/tum-live";

const WATCH_TIMEOUT_MS = 10_000;

export interface WatchInfo {
  courseSlug: string;
  tumStreamId: number;
  title: string | null;
  courseName: string | null;
  /** Seconds, when TUM Live knows it. */
  durationSec: number | null;
  /** Pauses of 30 s or more, in recording seconds. */
  silences: Silence[];
  /** The page plays the recording from here: player time = recording time −
   * startOffset. */
  startOffsetSec: number;
  /** Where the page stops playing, in recording seconds. */
  endOffsetSec: number | null;
  /** The signed HLS playlist of each view, null when there is none. Never
   * log these or put them in storage. */
  playlistUrls: PlaylistUrls | null;
}

/** TUM Live's view kinds and their key in the ingest request. */
const VIEW_KINDS: Record<string, keyof PlaylistUrls> = {
  WATCH_VIEW_KIND_COMBINED: "combined",
  WATCH_VIEW_KIND_PRESENTATION: "presentation",
  WATCH_VIEW_KIND_CAMERA: "camera",
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function seconds(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0
    ? number
    : null;
}

/** The first TUM Live playlist of each view kind in `views[]`. */
function parsePlaylistUrls(views: unknown): PlaylistUrls | null {
  if (!Array.isArray(views)) {
    return null;
  }
  const urls: PlaylistUrls = {};
  for (const view of views) {
    if (!isRecord(view) || typeof view.kind !== "string") {
      continue;
    }
    const key = Object.hasOwn(VIEW_KINDS, view.kind)
      ? VIEW_KINDS[view.kind]
      : undefined;
    if (key && !urls[key] && isTumLivePlaylistUrl(view.playlistUrl)) {
      urls[key] = view.playlistUrl;
    }
  }
  return Object.keys(urls).length > 0 ? urls : null;
}

/** Reads the fields the extension uses from a watch response; every field
 * is optional. */
export function parseWatchResponse(
  ref: RecordingRef,
  body: unknown,
): WatchInfo {
  const root = isRecord(body) ? body : {};
  const stream = isRecord(root.stream) ? root.stream : {};
  const course = isRecord(root.course) ? root.course : {};
  const silences = Array.isArray(root.silences)
    ? root.silences.flatMap((entry): Silence[] => {
        if (!isRecord(entry)) {
          return [];
        }
        const start = seconds(entry.start);
        const end = seconds(entry.end);
        return start !== null && end !== null && end >= start
          ? [{ start, end }]
          : [];
      })
    : [];
  const duration = seconds(stream.duration);
  const startOffset = seconds(root.startOffset) ?? 0;
  const endOffset = seconds(root.endOffset);
  return {
    courseSlug: ref.courseSlug,
    tumStreamId: ref.tumStreamId,
    title: nonEmptyString(stream.displayName) ?? nonEmptyString(stream.name),
    courseName: nonEmptyString(course.name),
    durationSec: duration !== null && duration > 0 ? duration : null,
    silences,
    startOffsetSec: startOffset,
    endOffsetSec:
      endOffset !== null && endOffset > startOffset ? endOffset : null,
    playlistUrls: parsePlaylistUrls(root.views),
  };
}

/**
 * Fetches the watch data of a recording from the page's own origin. Returns
 * null when TUM Live doesn't answer in time or refuses (the backend then
 * resolves the recording on its own).
 */
export async function fetchWatchInfo(
  ref: RecordingRef,
  signal?: AbortSignal,
): Promise<WatchInfo | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WATCH_TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const url = `${location.origin}/api/v2/streams/${encodeURIComponent(ref.courseSlug)}/${ref.tumStreamId}/watch`;
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return parseWatchResponse(ref, await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
