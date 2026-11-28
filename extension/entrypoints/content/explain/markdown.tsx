/**
 * Renders the AI's reply (see `lib/explain/markdown.ts`) as React elements;
 * the text is never inserted as HTML.
 */
import { parseMarkdown, type InlineNode } from "@/lib/explain/markdown";

function Inline({ nodes }: { nodes: InlineNode[] }) {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "strong":
        return (
          <strong key={index} className="font-semibold">
            {node.text}
          </strong>
        );
      case "em":
        return <em key={index}>{node.text}</em>;
      case "code":
        return (
          <code
            key={index}
            className="rounded bg-muted px-1 py-px font-mono text-[0.85em]"
          >
            {node.text}
          </code>
        );
      case "text":
        return <span key={index}>{node.text}</span>;
    }
  });
}

export function Markdown({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className="flex flex-col gap-2 break-words">
      {blocks.map((block, index) => {
        if (block.kind === "paragraph") {
          return (
            <p key={index}>
              <Inline nodes={block.content} />
            </p>
          );
        }
        const items = block.items.map((item, itemIndex) => (
          <li key={itemIndex}>
            <Inline nodes={item} />
          </li>
        ));
        return block.ordered ? (
          <ol key={index} className="flex list-decimal flex-col gap-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={index} className="flex list-disc flex-col gap-1 pl-5">
            {items}
          </ul>
        );
      })}
    </div>
  );
}
