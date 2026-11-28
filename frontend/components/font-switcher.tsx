"use client";

/*
 * TEMPORARY: lets the team compare typefaces at full size while clicking
 * around. Remove this component, lib/typefaces.ts, the font block in
 * app/globals.css and the extra fonts in app/layout.tsx once one is chosen.
 */
import { useId, useSyncExternalStore } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  DEFAULT_TYPEFACE,
  isTypeface,
  TYPEFACE_STORAGE_KEY,
  TYPEFACES,
  type Typeface,
} from "@/lib/typefaces";

const CHANGE_EVENT = "typeface-change";

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

function readTypeface(): Typeface {
  const current = document.documentElement.dataset.font;
  return isTypeface(current) ? current : DEFAULT_TYPEFACE;
}

function applyTypeface(typeface: Typeface) {
  document.documentElement.dataset.font = typeface;
  try {
    localStorage.setItem(TYPEFACE_STORAGE_KEY, typeface);
  } catch {
    // Private windows may block storage; the choice then lasts for this page.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function FontSwitcher() {
  const id = useId();
  const typeface = useSyncExternalStore(
    subscribe,
    readTypeface,
    () => DEFAULT_TYPEFACE,
  );

  return (
    <div className="flex flex-col gap-1.5 px-2 group-data-[collapsible=icon]:hidden">
      <label htmlFor={id} className="text-caption text-sidebar-muted">
        Typeface
      </label>
      <Select
        items={TYPEFACES}
        value={typeface}
        onValueChange={(value) => {
          if (isTypeface(value)) {
            applyTypeface(value);
          }
        }}
      >
        <SelectTrigger
          id={id}
          size="sm"
          className="w-full border-sidebar-border bg-sidebar-accent text-sidebar-accent-foreground hover:bg-white/12 focus-visible:border-sidebar-ring focus-visible:ring-sidebar-ring/40 dark:bg-sidebar-accent dark:hover:bg-white/12 [&_svg]:text-sidebar-muted!"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TYPEFACES.map((entry) => (
            <SelectItem key={entry.value} value={entry.value}>
              {entry.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
