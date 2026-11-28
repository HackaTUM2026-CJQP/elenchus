"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { RotateCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Fetches the current route again on the server. */
export function RetryButton({ label = "Try again" }: { label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      <RotateCwIcon
        data-icon="inline-start"
        className={pending ? "animate-spin" : undefined}
        aria-hidden
      />
      {pending ? "Retrying…" : label}
    </Button>
  );
}
