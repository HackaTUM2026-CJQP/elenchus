import { ApiClient } from "@/lib/api-client";

export const api = new ApiClient();

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function getTumLiveJumpUrl(lectureUrl: string, seconds: number): string {
  const sec = Math.max(0, Math.floor(seconds));
  const sep = lectureUrl.includes("?") ? "&" : "?";
  return `${lectureUrl}${sep}t=${sec}`;
}

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;
