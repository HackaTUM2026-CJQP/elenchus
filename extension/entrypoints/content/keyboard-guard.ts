/**
 * While a quiz or the lecture summary covers the player, keys pressed
 * outside our overlay (focus on the page or the player) must not reach
 * Video.js or TUM Live: Space or K would resume the video, J/L/arrows/digits
 * would seek. Enter and Esc still work as the quiz's shortcuts. Keys typed
 * into the page's own text fields (e.g. the chat) are left alone.
 */

/** Video.js and TUM Live hotkeys that would resume or move the video. */
const BLOCKED_KEYS = new Set([
  " ",
  "Spacebar",
  "k",
  "K",
  "j",
  "J",
  "l",
  "L",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "MediaPlayPause",
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
]);

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export interface KeyboardGuardOptions {
  /** Whether an overlay that owns the keyboard is open. */
  isActive(): boolean;
  /** The shadow host of our UI; its own key events are handled by React. */
  uiHost(): Element | null;
  onEnter(): void;
  onEscape(): void;
}

/** Installs the guard; returns a function that removes it. */
export function installKeyboardGuard(
  options: KeyboardGuardOptions,
): () => void {
  const listener = (event: KeyboardEvent) => {
    if (!options.isActive() || event.defaultPrevented) {
      return;
    }
    const host = options.uiHost();
    if (host && event.composedPath().includes(host)) {
      return;
    }
    if (isEditable(event.target)) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
      options.onEnter();
    } else if (event.key === "Escape") {
      event.stopImmediatePropagation();
      options.onEscape();
    } else if (BLOCKED_KEYS.has(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener("keydown", listener, true);
  return () => window.removeEventListener("keydown", listener, true);
}
