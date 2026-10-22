import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { nextHeadingId } from "@/lib/content";

function nodeText(children: React.ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(nodeText).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return nodeText(children.props.children);
  }
  return "";
}

export default function Prose({ content }: { content: string }) {
  const headingCounts = new Map<string, number>();
  const components: Components = {
    h2: ({ children }) => (
      <h2 id={nextHeadingId(nodeText(children), headingCounts)}>{children}</h2>
    ),
    h3: ({ children }) => (
      <h3 id={nextHeadingId(nodeText(children), headingCounts)}>{children}</h3>
    ),
  };

  return (
    <div className="prose">
      <ReactMarkdown components={components} rehypePlugins={[rehypeSanitize]}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
