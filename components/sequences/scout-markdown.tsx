import type { ReactNode } from "react";
import { parseScoutMarkdown, type Inline } from "@/lib/scout/markdown";

function renderInlines(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    if (node.type === "text") return node.text;
    if (node.type === "break") return <br key={index} />;
    if (node.type === "bold") return <strong key={index}>{renderInlines(node.children)}</strong>;
    if (node.type === "italic") return <em key={index}>{renderInlines(node.children)}</em>;
    return (
      <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">
        {renderInlines(node.children)}
      </a>
    );
  });
}

/** Assistant text only. User messages stay plain strings. */
export function ScoutMarkdown({ text }: { text: string }) {
  const blocks = parseScoutMarkdown(text);
  if (!blocks.length) return null;
  return (
    <div className="scout-markdown mr-6 min-w-0 text-sm">
      {blocks.map((block, index) =>
        block.type === "list" ? (
          block.ordered ? (
            <ol key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInlines(item)}</li>
              ))}
            </ol>
          ) : (
            <ul key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInlines(item)}</li>
              ))}
            </ul>
          )
        ) : (
          <p key={index}>{renderInlines(block.children)}</p>
        ),
      )}
    </div>
  );
}
