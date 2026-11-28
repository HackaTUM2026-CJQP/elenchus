/**
 * Where the backend lives. Pure functions so that both the browser code
 * (`import.meta.env.WXT_BACKEND_URL`) and `wxt.config.ts` (which derives the
 * manifest's `host_permissions` from the same value) can use them.
 */

export const DEFAULT_BACKEND_URL = "http://localhost:8000";

/**
 * Validates a configured backend URL and returns it without a trailing
 * slash; an empty or missing value gives {@link DEFAULT_BACKEND_URL}.
 */
export function resolveBackendUrl(raw: string | undefined): string {
  const value = raw?.trim() || DEFAULT_BACKEND_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WXT_BACKEND_URL is not a valid URL: "${value}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`WXT_BACKEND_URL must use http or https: "${value}"`);
  }
  if (url.protocol === "http:" && !isLocalHost(url.hostname)) {
    // The backend receives signed TUM Live playlist URLs, video frames and
    // chat questions, so only a backend on this machine may skip TLS.
    throw new Error(
      `WXT_BACKEND_URL must use https except for a local backend: "${value}"`,
    );
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      `WXT_BACKEND_URL must not contain credentials, a query or a fragment: "${value}"`,
    );
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** Loopback names a plain-http development backend may use. */
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost")
  );
}

/**
 * The match pattern that lets the background script call the backend.
 * Match patterns can't name a port, and one without a port matches all of
 * them, so `http://localhost:8000` becomes `http://localhost/*`.
 */
export function backendHostPermission(backendUrl: string): string {
  const url = new URL(backendUrl);
  return `${url.protocol}//${url.hostname}/*`;
}
