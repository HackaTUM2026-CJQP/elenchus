import { useSyncExternalStore } from "react";

/**
 * The open question lives in the URL hash (`#question-<id>`), so the chart,
 * the needs-attention list and the question list can open it without sharing
 * React state, and a link to a single question can be shared.
 */
const HASH_PREFIX = "#question-";
const CHANGE_EVENT = "question-selection-change";

export function questionHash(questionId: string): string {
  return `${HASH_PREFIX}${questionId}`;
}

function readSelection(): string | null {
  const { hash } = window.location;
  if (!hash.startsWith(HASH_PREFIX)) {
    return null;
  }
  const id = decodeURIComponent(hash.slice(HASH_PREFIX.length));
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
