/**
 * Saving an export: a file name from the lecture, and the download itself
 * through a Blob URL and a temporary `<a download>` (no `downloads`
 * permission needed).
 */
import type { ExportFilter } from "./asked-questions";

export type ExportKind = "anki" | "csv";

const EXTENSIONS: Record<ExportKind, string> = {
  anki: "tsv",
  csv: "csv",
};

/** Lowercase ASCII words joined by `-`, umlauts folded (`Übung` → `ubung`). */
export function fileSlug(text: string, maxLength = 60): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, maxLength)
    .replace(/^-+|-+$/g, "");
}

/** E.g. `deep-learning-lecture-5-76593-anki-mistakes.tsv`. */
export function exportFileName(params: {
  lectureTitle: string | null;
  courseSlug: string;
  tumStreamId: number;
  kind: ExportKind;
  filter: ExportFilter;
}): string {
  const name =
    fileSlug(params.lectureTitle ?? "") || fileSlug(params.courseSlug);
  const parts = [
    name || "lecture",
    String(params.tumStreamId),
    params.kind === "anki" ? "anki" : "questions",
  ];
  if (params.filter === "mistakes") {
    parts.push("mistakes");
  }
  return `${parts.join("-")}.${EXTENSIONS[params.kind]}`;
}

/** How long the Blob URL stays valid after the click: the browser reads
 * it asynchronously. */
const REVOKE_AFTER_MS = 60_000;

/**
 * Downloads `content` as a file. The temporary link goes into `container`
 * (inside the extension's shadow root, so the page's click handlers never
 * see it) and is removed right after the click.
 */
export function downloadTextFile(params: {
  content: string;
  fileName: string;
  mimeType: string;
  container: HTMLElement;
}): void {
  const blob = new Blob([params.content], { type: params.mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = params.fileName;
  link.rel = "noopener";
  link.hidden = true;
  params.container.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}
