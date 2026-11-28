import { describe, expect, it } from "vitest";

import { parseInline, parseMarkdown } from "./markdown";

describe("parseInline", () => {
  it("splits bold, italic and code runs", () => {
    expect(parseInline("A **stack** is *LIFO*, see `push()`.")).toEqual([
      { kind: "text", text: "A " },
      { kind: "strong", text: "stack" },
      { kind: "text", text: " is " },
      { kind: "em", text: "LIFO" },
      { kind: "text", text: ", see " },
      { kind: "code", text: "push()" },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves identifiers and lone stars alone", () => {
    expect(parseInline("call snake_case_name with a * b * c")).toEqual([
      { kind: "text", text: "call snake_case_name with a * b * c" },
    ]);
  });

  it("supports underscores around words", () => {
    expect(parseInline("__key__ and _note_")).toEqual([
      { kind: "strong", text: "key" },
      { kind: "text", text: " and " },
      { kind: "em", text: "note" },
    ]);
  });
});

describe("parseMarkdown", () => {
  it("parses paragraphs and joins wrapped lines", () => {
    expect(parseMarkdown("First line\nsame paragraph.\n\nSecond.")).toEqual([
      {
        kind: "paragraph",
        content: [{ kind: "text", text: "First line same paragraph." }],
      },
      { kind: "paragraph", content: [{ kind: "text", text: "Second." }] },
    ]);
  });

  it("parses bullet and numbered lists", () => {
    const blocks = parseMarkdown(
      "Key points:\n- one\n* two\n  continued\n1. first\n2) second",
    );
    expect(blocks).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "Key points:" }] },
      {
        kind: "list",
        ordered: false,
        items: [
          [{ kind: "text", text: "one" }],
          [{ kind: "text", text: "two continued" }],
        ],
      },
      {
        kind: "list",
        ordered: true,
        items: [
          [{ kind: "text", text: "first" }],
          [{ kind: "text", text: "second" }],
        ],
      },
    ]);
  });

  it("keeps the text of headings and ignores blank input", () => {
    expect(parseMarkdown("## Summary\r\nDone")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "Summary Done" }] },
    ]);
    expect(parseMarkdown("  \n\n")).toEqual([]);
  });
});
