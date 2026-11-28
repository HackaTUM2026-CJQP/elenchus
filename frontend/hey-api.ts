import type { CreateClientConfig } from "@/lib/api-client/client.gen";

const DEFAULT_BACKEND_URL = "http://localhost:8000";

/**
 * The dashboard talks to the backend from the server (Server Components and
 * Server Functions), so BACKEND_URL is the one that matters. Code running in
 * the browser can only see variables prefixed with NEXT_PUBLIC_.
 */
export function backendBaseUrl(): string {
  const url =
    typeof window === "undefined"
      ? (process.env.BACKEND_URL ?? process.env.NEXT_PUBLIC_BACKEND_URL)
      : process.env.NEXT_PUBLIC_BACKEND_URL;
  return (url ?? DEFAULT_BACKEND_URL).replace(/\/+$/, "");
}

export const createClientConfig: CreateClientConfig = (config) => ({
  ...config,
  baseUrl: backendBaseUrl(),
});
