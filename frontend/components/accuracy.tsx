import {
  ACCURACY_BANDS,
  accuracyBand,
  type AccuracyBand,
} from "@/lib/accuracy";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** A dot in the color of the accuracy band; empty ring without answers. */
export function AccuracyDot({
  fraction,
  className,
}: {
  fraction: number | null | undefined;
  className?: string;
}) {
  const band = accuracyBand(fraction);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        band
          ? ACCURACY_BANDS[band].fill
          : "border-2 border-muted-foreground/50",
        className,
      )}
    />
  );
}

/**
 * Small bar plus percentage for lists and tables. The text stays in the
 * normal ink; the bar carries the band color.
 */
export function AccuracyMeter({
  fraction,
  className,
  emptyLabel = "No answers",
}: {
  fraction: number | null | undefined;
  className?: string;
  emptyLabel?: string;
}) {
  const band = accuracyBand(fraction);
  if (band === null || fraction === null || fraction === undefined) {
    return (
      <span className={cn("text-caption text-muted-foreground", className)}>
        {emptyLabel}
      </span>
    );
  }
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span
        aria-hidden
        className="relative h-1.5 w-full max-w-16 min-w-10 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            ACCURACY_BANDS[band].fill,
          )}
          style={{ width: `${Math.max(fraction * 100, 4)}%` }}
        />
      </span>
      <span className="w-9 text-right text-sm font-medium tabular-nums">
        {formatPercent(fraction)}
      </span>
    </span>
  );
}

const LEGEND_ORDER: AccuracyBand[] = ["weak", "mixed", "solid"];

/** Explains the accuracy colors once per page. */
export function AccuracyLegend({ className }: { className?: string }) {
  return (
    <ul
      aria-label="Accuracy colors"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground",
        className,
      )}
    >
      {LEGEND_ORDER.map((band) => (
        <li key={band} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("size-2.5 rounded-full", ACCURACY_BANDS[band].fill)}
          />
          <span>
            <span className="text-foreground tabular-nums">
              {ACCURACY_BANDS[band].range}
            </span>{" "}
            {ACCURACY_BANDS[band].label.toLowerCase()}
          </span>
        </li>
      ))}
    </ul>
  );
}
