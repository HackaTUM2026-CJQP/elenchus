/**
 * Runtime configuration of the generated Hey API client (`lib/api-client/`,
 * see `openapi-ts.config.ts`). Only the background script calls the backend;
 * content scripts and the popup message it (`lib/messaging.ts`).
 */
import type { CreateClientConfig } from "@/lib/api-client/client.gen";
import { resolveBackendUrl } from "@/lib/backend-url";

/** WXT_BACKEND_URL from extension/.env, or http://localhost:8000. Extensions
 * have no `process.env`; WXT inlines `import.meta.env` at build time. */
const BACKEND_URL = resolveBackendUrl(import.meta.env.WXT_BACKEND_URL);

export const createClientConfig: CreateClientConfig = (config) => ({
  ...config,
  baseUrl: BACKEND_URL,
  // Requests to our backend never carry cookies or the page as referrer, and
  // quiz data must never come from the HTTP cache.
  credentials: "omit",
  referrerPolicy: "no-referrer",
  cache: "no-store",
});
