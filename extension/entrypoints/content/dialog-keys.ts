/**
 * Keyboard helpers for the overlays' dialogs inside the shadow root.
 */
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The element that has the focus inside the shadow root of `element`. */
export function activeElementIn(element: Element): Element | null {
  const root = element.getRootNode();
  return root instanceof ShadowRoot || root instanceof Document
    ? root.activeElement
    : null;
}

/**
 * Keeps Tab and Shift+Tab inside a dialog: from the last focusable element
 * to the first and back. Returns true when it moved the focus.
 */
export function trapTab(
  event: ReactKeyboardEvent<HTMLElement>,
  dialog: HTMLElement | null,
): boolean {
  if (event.key !== "Tab" || !dialog) {
    return false;
  }
  const focusable = Array.from(
    dialog.querySelectorAll<HTMLElement>(FOCUSABLE),
  ).filter((element) => element.getClientRects().length > 0);
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return true;
  }
  const active = activeElementIn(dialog);
  const inside = active instanceof Node && dialog.contains(active);
  if (event.shiftKey && (active === first || !inside)) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (active === last || !inside)) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/** Whether a key event comes from a control that handles Enter itself. */
export function isOwnEnterTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "BUTTON" ||
      target.tagName === "A" ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.getAttribute("role") === "button")
  );
}

/** A key pressed without Ctrl, Cmd or Alt. */
export function isPlainKey(event: ReactKeyboardEvent): boolean {
  return !event.ctrlKey && !event.metaKey && !event.altKey;
}
