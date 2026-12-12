import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import ProseCodeBlock from "@/components/ProseCodeBlock";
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

function ProseImage({ src, alt, title }: React.ComponentProps<"img">) {
  // rehype-sanitize 已拦截 javascript: 等协议；这里再兜一层，只放行站内媒体与 http(s) 外链。
  const source = typeof src === "string" ? src : "";
  const isMedia = source.startsWith("/media/");
  const isExternal = /^https?:\/\//i.test(source);
  if (!isMedia && !isExternal) return null;

  return (
    // 媒体走动态的 /media 私有路由，不接 next/image 优化器。
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={source}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
      decoding="async"
      referrerPolicy={isExternal ? "no-referrer" : undefined}
    />
  );
}

export default function Prose({ content }: { content: string }) {
  const headingCounts = new Map<string, number>();
  const components: Components = {
    h2: ({ children }) => {
      const id = nextHeadingId(nodeText(children), headingCounts);
      return (
        <h2 className="prose-heading" id={id}>
          {children}
          <a aria-label="本节链接" className="prose-heading__anchor" href={`#${id}`}>
            #
          </a>
        </h2>
      );
    },
    h3: ({ children }) => {
      const id = nextHeadingId(nodeText(children), headingCounts);
      return (
        <h3 className="prose-heading" id={id}>
          {children}
          <a aria-label="本节链接" className="prose-heading__anchor" href={`#${id}`}>
            #
          </a>
        </h3>
      );
    },
    pre: ({ children }) => <ProseCodeBlock>{children}</ProseCodeBlock>,
    img: ProseImage,
  };

  return (
    <div className="prose">
      <ReactMarkdown
        components={components}
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
