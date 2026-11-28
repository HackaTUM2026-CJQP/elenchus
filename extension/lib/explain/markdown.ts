/**
 * The small part of Markdown the AI's explanations use ("plain markdown
 * without headings"): paragraphs, bullet and numbered lists, **bold**,
 * *italic* and `code`. Parsed into blocks that React renders as elements,
 * so the reply is never injected as HTML.
 */

export type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "code"; text: string };

export type MarkdownBlock =
  | { kind: "paragraph"; content: InlineNode[] }
  | { kind: "list"; ordered: boolean; items: InlineNode[][] };

const BULLET = /^\s*(?:[-*+•])\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
/** A heading marker the model added anyway; the text is kept. */
const HEADING = /^\s{0,3}#{1,6}\s+/;
/** Bold, code and italic runs; underscores only around whole words, so
 * identifiers like `snake_case_name` stay as they are. */
const INLINE =
  /(\*\*[^*\n]+\*\*|(?<!\w)__[^_\n]+__(?!\w)|`[^`\n]+`|\*[^*\s][^*\n]*\*|(?<!\w)_[^_\s][^_\n]*_(?!\w))/;

/** Splits text into plain, bold, italic and code runs. */
export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const pushText = (value: string) => {
    if (!value) {
      return;
    }
    const last = nodes.at(-1);
    if (last?.kind === "text") {
      last.text += value;
    } else {
      nodes.push({ kind: "text", text: value });
    }
  };
  for (const part of text.split(INLINE)) {
    if (!part) {
      continue;
    }
    if (
      (part.startsWith("**") && part.endsWith("**") && part.length > 4) ||
      (part.startsWith("__") && part.endsWith("__") && part.length > 4)
    ) {
      nodes.push({ kind: "strong", text: part.slice(2, -2) });
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      nodes.push({ kind: "code", text: part.slice(1, -1) });
    } else if (
      part.length > 2 &&
      ((part.startsWith("*") && part.endsWith("*")) ||
        (part.startsWith("_") && part.endsWith("_")))
    ) {
      nodes.push({ kind: "em", text: part.slice(1, -1) });
    } else {
      pushText(part);
    }
  }
  return nodes;
}

/** Parses the reply into paragraphs and lists. */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({
        kind: "paragraph",
        content: parseInline(paragraph.join(" ")),
      });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map(parseInline),
      });
      list = null;
    }
  };

  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.replace(HEADING, "").trimEnd();
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      flushParagraph();
      const ordered = numbered !== null;
      if (list && list.ordered !== ordered) {
        flushList();
      }
      list ??= { ordered, items: [] };
      list.items.push(item[1]!.trim());
      continue;
    }
    if (list && /^\s+/.test(rawLine)) {
      // An indented continuation of the last list item.
      const items = list.items;
      items[items.length - 1] = `${items.at(-1)} ${line.trim()}`;
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}
