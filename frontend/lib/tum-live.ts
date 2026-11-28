const TUM_LIVE_HOSTS = new Set(["live.rbg.tum.de", "tum.live"]);

export const TUM_LIVE_URL_HINT =
  "Paste a recording link like https://live.rbg.tum.de/w/<course>/<id>.";

export interface TumLiveRecording {
  courseSlug: string;
  tumStreamId: number;
}

/**
 * Recognizes TUM Live recording links (`/w/<courseSlug>/<streamId>`, with an
 * optional `/<version>` and query string) on live.rbg.tum.de and tum.live.
 */
export function parseTumLiveUrl(input: string): TumLiveRecording | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  if (!TUM_LIVE_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  const match =
    /^\/w\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/(\d{1,16})(?:\/[^/]*)?\/?$/.exec(
      url.pathname,
    );
  if (!match) {
    return null;
  }
  // The backend accepts IDs up to 2^53 - 1, the largest safe integer.
  const tumStreamId = Number(match[2]);
  if (!Number.isSafeInteger(tumStreamId) || tumStreamId <= 0) {
    return null;
  }
  return { courseSlug: match[1], tumStreamId };
}
