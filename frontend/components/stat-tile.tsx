import { TriangleAlertIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** A row of key figures; each tile is one term and its value. */
export function StatTiles({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <dl aria-label={label} className={cn("grid gap-3", className)}>
      {children}
    </dl>
  );
}

/**
 * One key figure in a bordered card. The "attention" tone tints it orange for
 * the one figure that asks the lecturer to act; its value is large enough for
 * the orange ink, small text stays in the normal ink.
 */
export function StatTile({
  label,
  value,
  detail,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone?: "default" | "attention";
  className?: string;
}) {
  const attention = tone === "attention";
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-4 pt-3.5 pb-4",
        attention && "border-accuracy-weak/35 bg-accuracy-weak-surface",
        className,
      )}
    >
      <dt
        className={cn(
          "flex items-center gap-1.5 text-caption text-muted-foreground",
          attention && "font-medium text-foreground",
        )}
      >
        {attention && (
          <TriangleAlertIcon
            className="size-3.5 shrink-0 text-accuracy-weak-ink"
            aria-hidden
          />
        )}
        {label}
      </dt>
      <dd
        className={cn(
          "flex items-center gap-2 text-[1.625rem] leading-8 font-semibold tracking-tight tabular-nums",
          attention && "text-accuracy-weak-ink",
        )}
      >
        {value}
      </dd>
      {detail && (
        <dd className="text-caption text-pretty text-muted-foreground">
          {detail}
        </dd>
      )}
    </div>
  );
}
