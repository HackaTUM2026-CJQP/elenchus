/**
 * Wires "Explain what just happened" into the content script: one UI store
 * and element for the whole page, and a controller per recording page.
 */
import type { ReactElement } from "react";

import type { RecordingRef } from "@/lib/tum-live";

import type { PlayerTracker } from "../player";
import { createStore, type ContentState, type Store } from "../store";
import {
  ExplainController,
  initialExplainUiState,
  type ExplainActions,
  type ExplainUiState,
} from "./explain-controller";
import { ExplainLayer } from "./explain-layer";

export interface ExplainFeature {
  /** Rendered next to the quiz UI inside the shadow root. */
  element: ReactElement;
  /** Follows one recording page; returns the function that stops it. */
  attach(ref: RecordingRef, player: PlayerTracker): () => void;
}

export function createExplainFeature(
  content: Store<ContentState>,
): ExplainFeature {
  const store = createStore<ExplainUiState>(initialExplainUiState);
  let controller: ExplainController | null = null;
  const actions: ExplainActions = {
    open: () => controller?.open(),
    close: () => controller?.close(),
    ask: (text) => controller?.ask(text) ?? false,
    retry: () => controller?.retry(),
  };
  return {
    element: <ExplainLayer store={store} content={content} actions={actions} />,
    attach(ref, player) {
      controller?.dispose();
      const current = new ExplainController(ref, content, player, store);
      controller = current;
      current.start();
      return () => {
        current.dispose();
        if (controller === current) {
          controller = null;
        }
      };
    },
  };
}
