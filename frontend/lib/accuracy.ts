/** Questions below this accuracy are flagged as topics needing attention. */
export const NEEDS_ATTENTION_THRESHOLD = 0.45;

/** Text color for an accuracy value: red when weak, amber when mixed. */
export function accuracyTextClass(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined) {
    return "text-muted-foreground";
  }
  if (fraction < NEEDS_ATTENTION_THRESHOLD) {
    return "text-destructive";
  }
  if (fraction < 0.7) {
    return "text-amber-600 dark:text-amber-400";
  }
  return "text-emerald-600 dark:text-emerald-400";
}
