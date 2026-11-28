/**
 * TUM Live URLs. Recordings live at `/w/<courseSlug>/<streamId>` (optionally
 * followed by `/<version>`) on both `live.rbg.tum.de` and `tum.live`.
 */

export const TUM_LIVE_ORIGIN = "https://live.rbg.tum.de";

export const TUM_LIVE_HOSTS = ["live.rbg.tum.de", "tum.live"] as const;

/** Match patterns of every TUM Live page, for content scripts and
 * `host_permissions`. */
export const TUM_LIVE_MATCHES = ["*://live.rbg.tum.de/*", "*://tum.live/*"];

/** Same rules as the backend's `SLUG_PATTERN` and stream ID bounds. */
const RECORDING_PATH =
  /^\/w\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/([0-9]{1,16})(?:\/[A-Za-z0-9_-]{1,32})?\/?$/;

export interface RecordingRef {
  courseSlug: string;
  tumStreamId: number;
}

function toUrl(url: string | URL | null | undefined): URL | null {
  if (!url) {
    return null;
  }
  try {
    return typeof url === "string" ? new URL(url) : url;
  } catch {
    return null;
  }
}

export function isTumLiveUrl(url: string | URL | null | undefined): boolean {
  const parsed = toUrl(url);
  return (
    parsed !== null &&
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    (TUM_LIVE_HOSTS as readonly string[]).includes(parsed.hostname)
  );
}

/** The course slug and stream ID of a recording page, or null for any other
 * page. */
export function parseRecordingUrl(
  url: string | URL | null | undefined,
): RecordingRef | null {
  const parsed = toUrl(url);
  if (!parsed || !isTumLiveUrl(parsed)) {
    return null;
  }
  const match = RECORDING_PATH.exec(parsed.pathname);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  const tumStreamId = Number(match[2]);
  if (!isStreamId(tumStreamId)) {
    return null;
  }
  return { courseSlug: match[1], tumStreamId };
}

/** Longer than any signed playlist URL TUM Live hands out. */
const MAX_PLAYLIST_URL_LENGTH = 4096;

/**
 * Whether a value is an HLS playlist on TUM Live's own hosts, like the
 * signed `playlistUrl` of a watch response's view
 * (`https://edge.live.rbg.tum.de/vod/<id>/<version>/playlist.m3u8?jwt=...`).
 * The backend refuses any other URL, and download links are not playlists.
 */
export function isTumLivePlaylistUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_PLAYLIST_URL_LENGTH) {
    return false;
  }
  const url = toUrl(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !url.pathname.endsWith(".m3u8")
  ) {
    return false;
  }
  const host = url.hostname;
  return TUM_LIVE_HOSTS.some(
    (tumLiveHost) => host === tumLiveHost || host.endsWith(`.${tumLiveHost}`),
  );
}

/** Whether a value is a valid TUM Live stream ID (a positive integer that
 * JavaScript represents exactly). */
export function isStreamId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Link to a recording, optionally at a position in seconds (TUM Live's
 * `t` query parameter). */
export function recordingUrl(ref: RecordingRef, atSeconds?: number): string {
  const base = `${TUM_LIVE_ORIGIN}/w/${encodeURIComponent(ref.courseSlug)}/${ref.tumStreamId}`;
  return atSeconds === undefined
    ? base
    : `${base}?t=${Math.max(0, Math.floor(atSeconds))}`;
}
