/**
 * Public Sans, the typeface of the lecturer dashboard, for the UI on TUM Live.
 *
 * Chrome ignores `@font-face` rules inside a shadow root, so the content
 * script registers the font on the page's document instead. Only the Latin
 * subset (which covers German) is loaded; the extension pages import the
 * full `@fontsource-variable/public-sans` CSS.
 */
import latinUrl from "@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2?url";

export const FONT_FAMILY = "Public Sans Variable";

/** The Latin range of the fontsource subset. */
const LATIN_RANGE =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

/** Where the bundled font file is: inlined, or a web-accessible file. */
function fontUrl(): string {
  if (latinUrl.startsWith("data:")) {
    return latinUrl;
  }
  return browser.runtime.getURL(
    latinUrl as Parameters<typeof browser.runtime.getURL>[0],
  );
}

/**
 * Adds Public Sans to the page's fonts once. Until it loads, or if it can't,
 * the UI falls back to the system sans serif.
 */
export function registerPageFont(doc: Document = document): void {
  for (const face of doc.fonts) {
    if (face.family.replace(/"/g, "") === FONT_FAMILY) {
      return;
    }
  }
  const face = new FontFace(
    FONT_FAMILY,
    `url("${fontUrl()}") format("woff2")`,
    {
      weight: "100 900",
      style: "normal",
      display: "swap",
      unicodeRange: LATIN_RANGE,
    },
  );
  doc.fonts.add(face);
  face.load().catch(() => {
    // The system sans serif stays in place.
  });
}
