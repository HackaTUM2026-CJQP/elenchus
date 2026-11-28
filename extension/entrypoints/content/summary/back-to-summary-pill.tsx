/**
 * The floating "Back to Retry mistakes" (or "Practice weak areas", "Review
 * answers") button while the student rewatches a part of the lecture from
 * the summary. Like "Back to Quiz", it sits above Video.js's control bar,
 * inside the player, so it stays visible in fullscreen; the × next to it
 * closes the summary for good.
 */
import { Undo2, X } from "lucide-react";

export function BackToSummaryPill({
  viewTitle,
  onBack,
  onClose,
}: {
  viewTitle: string;
  onBack: () => void;
  onClose: () => void;
}) {
  // The focus stays on the player while rewatching, so its own hotkeys
  // (pause, seek) work; the pill is the player's last Tab stop.
  return (
    <div className="pointer-events-none absolute right-3 bottom-14 flex items-center gap-1.5 @md:right-4 @md:bottom-16">
      <button
        type="button"
        onClick={onBack}
        className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg ring-1 ring-black/10 transition-transform outline-none hover:scale-[1.03] focus-visible:ring-4 focus-visible:ring-sky-400"
      >
        <Undo2 className="size-4" aria-hidden="true" />
        Back to {viewTitle}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close the lecture summary"
        title="Close the lecture summary"
        className="pointer-events-auto inline-flex size-9 items-center justify-center rounded-full bg-card text-muted-foreground shadow-lg ring-1 ring-black/10 outline-none hover:text-foreground focus-visible:ring-4 focus-visible:ring-sky-400"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
