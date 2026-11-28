/**
 * The "Explain what just happened" UI inside the player: the pill in the
 * bottom-right corner while the student has paused the video, and the
 * compact explanation panel it opens. Both sit above Video.js's control
 * bar, inside `.video-js`, so they work in fullscreen too.
 */
import { cn } from "cn";
import { Sparkles } from "lucide-react";

import { useStore, type ContentState, type Store } from "../store";
import type { ExplainActions, ExplainUiState } from "./explain-controller";
import { ExplainPanel } from "./explain-panel";

export function ExplainLayer({
  store,
  content,
  actions,
}: {
  store: Store<ExplainUiState>;
  content: Store<ContentState>;
  actions: ExplainActions;
}) {
  const { pillVisible, panel, focusKey } = useStore(store);
  const { lecture, dark } = useStore(content);
  if (!lecture || (!pillVisible && !panel)) {
    return null;
  }

  return (
    <div
      className={cn(
        "@container pointer-events-none absolute inset-0 overflow-hidden font-sans text-sm leading-normal text-foreground antialiased",
        dark && "dark",
      )}
    >
      {panel ? (
        <ExplainPanel
          // A new pause position starts with an empty question field.
          key={panel.anchorPlayerSec}
          conversation={panel}
          startOffsetSec={lecture.startOffsetSec}
          focusKey={focusKey}
          actions={actions}
        />
      ) : (
        <ExplainPill actions={actions} />
      )}
    </div>
  );
}

function ExplainPill({ actions }: { actions: ExplainActions }) {
  return (
    <button
      type="button"
      onClick={() => actions.open()}
      className="pointer-events-auto absolute right-3 bottom-14 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white shadow-md ring-1 ring-white/20 backdrop-blur-sm transition-colors outline-none hover:bg-black/75 focus-visible:ring-4 focus-visible:ring-sky-400 @md:right-4 @md:bottom-16 @md:text-sm"
    >
      <Sparkles className="size-3.5 text-amber-300" aria-hidden="true" />
      Explain what just happened
    </button>
  );
}
