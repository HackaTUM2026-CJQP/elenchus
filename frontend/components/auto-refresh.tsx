"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";

import { RefreshCwIcon } from "lucide-react";

/**
 * Re-renders the current route on the server every few seconds while the
 * backend is still processing, and pauses while the tab is hidden.
 */
export function AutoRefresh({
  intervalMs = 5000,
  label = "Updating automatically while processing",
}: {
  intervalMs?: number;
  label?: string;
}) {
  const router = useRouter();

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") {
        startTransition(() => router.refresh());
      }
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs, router]);

  return (
    <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
      <RefreshCwIcon
        className="size-3.5 animate-spin [animation-duration:3s] motion-reduce:animate-none"
        aria-hidden
      />
      {label}
    </p>
  );
}
