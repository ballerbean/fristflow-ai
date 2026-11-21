"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import type { Article } from "@/lib/api";
import Lightbox from "./Lightbox";

/** 图片只接受站内绝对路径，拒绝 // 协议相对地址与外部 URL。 */
function sitePath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//");
}

/** 外链只放行 http(s)，其余协议（javascript:、data: 等）一律丢弃。 */
function externalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function GalleryCard({ article, images }: { article: Article; images: string[] }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  return (
    <article className="artifact-card artifact-card--gallery">
      <div
        className={`artifact-gallery${images.length === 1 ? " artifact-gallery--single" : ""}`}
      >
        {images.map((src, index) => (
          <button
            aria-label={`查看第 ${index + 1} 张图片：${article.title}`}
            className="artifact-gallery__item"
            key={`${src}-${index}`}
            onClick={() => setActiveIndex(index)}
            type="button"
          >
            <img alt={`${article.title} 图片 ${index + 1}`} loading="lazy" src={src} />
          </button>
        ))}
      </div>
      <div className="artifact-card__body">
        <p className="artifact-card__kicker u-label-cjk">图片</p>
        <h3 className="artifact-card__title">{article.title}</h3>
        {article.summary && <p className="artifact-card__summary">{article.summary}</p>}
      </div>
      {activeIndex !== null && (
        <Lightbox
          images={images}
          index={activeIndex}
          onClose={() => setActiveIndex(null)}
          onIndexChange={setActiveIndex}
          title={article.title}
        />
      )}
    </article>
  );
}

function ToolCard({ article, url }: { article: Article; url: string }) {
  return (
    <article className="artifact-card artifact-card--tool">
      <div className="artifact-card__body">
        <p className="artifact-card__kicker u-label-cjk">工具</p>
        <h3 className="artifact-card__title">{article.title}</h3>
        {article.summary && <p className="artifact-card__summary">{article.summary}</p>}
        <a
          aria-label={`打开工具：${article.title}`}
          className="artifact-card__action"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          打开工具<span aria-hidden="true"> ↗</span>
        </a>
      </div>
    </article>
  );
}

/** 站内入口卡：整卡可点，链接只接受站内绝对路径（复用 sitePath 的 // 与协议过滤）。 */
function EntryCard({
  article,
  href,
  cover,
}: {
  article: Article;
  href: string;
  cover?: string | null;
}) {
  return (
    <a
      aria-label={`打开作品：${article.title}`}
      className="artifact-card artifact-card--entry"
      href={href}
    >
      {/* 有封面就带上：入口卡本身只是文字块，没有图时整格会显得单薄。 */}
      {cover && (
        <span className="artifact-card__demo artifact-card__demo--cover">
          <img alt={`${article.title} 界面预览`} loading="lazy" src={cover} />
        </span>
      )}
      <div className="artifact-card__body">
        <p className="artifact-card__kicker u-label-cjk">作品</p>
        <h3 className="artifact-card__title">{article.title}</h3>
        {article.summary && <p className="artifact-card__summary">{article.summary}</p>}
        <span className="artifact-card__action">
          打开作品<span aria-hidden="true"> →</span>
        </span>
      </div>
    </a>
  );
}

function DemoCard({
  article,
  url,
  cover,
}: {
  article: Article;
  url: string;
  cover?: string | null;
}) {
  return (
    <article className="artifact-card artifact-card--demo">
      {/* 有封面图时用截图预览：整页 demo 在 16:9 框里用 iframe 只会露出顶部一条。 */}
      {cover ? (
        <a
          aria-label={`打开演示：${article.title}`}
          className="artifact-card__demo artifact-card__demo--cover"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          <img alt={`${article.title} 界面预览`} loading="lazy" src={cover} />
        </a>
      ) : (
        <div className="artifact-card__demo">
          <iframe
            loading="lazy"
            sandbox="allow-scripts"
            src={url}
            title={`${article.title} 在线演示`}
          />
        </div>
      )}
      <div className="artifact-card__body">
        <p className="artifact-card__kicker u-label-cjk">演示</p>
        <h3 className="artifact-card__title">{article.title}</h3>
        {article.summary && <p className="artifact-card__summary">{article.summary}</p>}
        <a
          aria-label={`在新窗口打开演示：${article.title}`}
          className="artifact-card__action"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          在新窗口打开演示<span aria-hidden="true"> ↗</span>
        </a>
      </div>
    </article>
  );
}

function PlainCard({ article }: { article: Article }) {
  return (
    <article className="artifact-card artifact-card--plain">
      <div className="artifact-card__body">
        <p className="artifact-card__kicker u-label-cjk">作品</p>
        <h3 className="artifact-card__title">{article.title}</h3>
        {article.summary && <p className="artifact-card__summary">{article.summary}</p>}
      </div>
    </article>
  );
}

export default function ArtifactCard({ article }: { article: Article }) {
  const meta = article.meta ?? {};
  const gallery: string[] = Array.isArray(meta.gallery) ? meta.gallery.filter(sitePath) : [];
  const entryUrl = sitePath(meta.entry_url) ? meta.entry_url : null;
  const demoPath = sitePath(meta.demo_path) ? meta.demo_path : null;
  const demoCover = sitePath(meta.cover) ? meta.cover : null;
  const toolUrl = externalUrl(meta.tool_url);
  const demoUrl = externalUrl(meta.demo_url);

  if (gallery.length > 0) {
    return <GalleryCard article={article} images={gallery} />;
  }
  if (entryUrl) {
    return <EntryCard article={article} cover={demoCover} href={entryUrl} />;
  }
  if (demoPath) {
    return <DemoCard article={article} cover={demoCover} url={demoPath} />;
  }
  if (toolUrl) {
    return <ToolCard article={article} url={toolUrl} />;
  }
  if (demoUrl) {
    return <DemoCard article={article} url={demoUrl} />;
  }
  return <PlainCard article={article} />;
}
