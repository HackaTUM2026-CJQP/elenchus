import { useSyncExternalStore } from "react";

import { QUESTION_HASH_PREFIX, questionHash } from "@/lib/question-hash";

/**
 * The open question lives in the URL hash (`#question-<id>`), so the question
 * list and the needs-attention page can open it without sharing React state,
 * and a link to a single question can be shared.
 */
const CHANGE_EVENT = "question-selection-change";

function readSelection(): string | null {
  const { hash } = window.location;
  if (!hash.startsWith(QUESTION_HASH_PREFIX)) {
    return null;
  }
  const id = decodeURIComponent(hash.slice(QUESTION_HASH_PREFIX.length));
  return id === "" ? null : id;
}

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useSelectedQuestionId(): string | null {
  return useSyncExternalStore(subscribe, readSelection, () => null);
}

function replaceHash(hash: string) {
  const { pathname, search } = window.location;
  // Next.js integrates replaceState into its router (no new server render).
  window.history.replaceState(null, "", `${pathname}${search}${hash}`);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function openQuestion(questionId: string) {
  replaceHash(questionHash(questionId));
}

export function closeQuestion() {
  if (readSelection() !== null) {
    replaceHash("");
  }
}
