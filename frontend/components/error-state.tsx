import { CloudOffIcon } from "lucide-react";

import { RetryButton } from "@/components/retry-button";

/** Shown when the backend can't deliver the data a page needs. */
export function ErrorState({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-12 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <CloudOffIcon className="size-6" aria-hidden />
      </span>
      <div className="flex max-w-md flex-col gap-1">
        <h2 className="font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
      <RetryButton />
    </div>
  );
}
