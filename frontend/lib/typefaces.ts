/*
 * TEMPORARY: the typefaces the team compares with the switcher in the
 * sidebar. Remove this file, components/font-switcher.tsx, the font block in
 * app/globals.css and the extra fonts in app/layout.tsx once one is chosen.
 */

export const TYPEFACES = [
  { value: "geist", label: "Geist" },
  { value: "inter", label: "Inter" },
  { value: "public-sans", label: "Public Sans" },
  { value: "dm-sans", label: "DM Sans" },
  { value: "figtree", label: "Figtree" },
  { value: "outfit", label: "Outfit" },
] as const;

export type Typeface = (typeof TYPEFACES)[number]["value"];

export const DEFAULT_TYPEFACE: Typeface = "public-sans";

/** localStorage key of the chosen typeface. */
export const TYPEFACE_STORAGE_KEY = "dashboard-typeface";

export function isTypeface(value: unknown): value is Typeface {
  return TYPEFACES.some((typeface) => typeface.value === value);
}

/**
 * Runs in <head> before the first paint, so a stored choice never flashes the
 * default typeface first.
 */
export const TYPEFACE_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  TYPEFACE_STORAGE_KEY,
)});if(${JSON.stringify(TYPEFACES.map((typeface) => typeface.value))}.indexOf(t)>=0)document.documentElement.setAttribute("data-font",t)}catch(e){}})()`;
