/**
 * The floating "Back to Quiz (MM:SS)" button while the student rewatches
 * the part of the lecture a question is about. It sits above Video.js's
 * control bar, inside the player, so it stays visible in fullscreen.
 */
import { Undo2 } from "lucide-react";

import { formatClock } from "@/lib/format";
import type { QuizFlowState } from "@/lib/quiz/quiz-flow";

import type { ContentActions } from "./store";

export function BackToQuizPill({
  quiz,
  actions,
}: {
  quiz: QuizFlowState;
  actions: ContentActions;
}) {
  const clock = formatClock(quiz.resumeAtPlayerSec);

  // The focus stays on the player while rewatching, so its own hotkeys
  // (pause, seek) work; the pill is the player's last Tab stop.
  return (
    <button
      type="button"
      onClick={() => actions.backToQuiz()}
      aria-label={`Back to quiz at ${clock}`}
      className="pointer-events-auto absolute right-3 bottom-14 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg ring-1 ring-black/10 transition-transform outline-none hover:scale-[1.03] focus-visible:ring-4 focus-visible:ring-sky-400 @md:right-4 @md:bottom-16"
    >
      <Undo2 className="size-4" aria-hidden="true" />
      Back to Quiz ({clock})
    </button>
  );
}
