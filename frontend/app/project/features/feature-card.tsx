import Link from "next/link";
import type { Article, FeatureStatus } from "@/lib/api";

const STATUS_LABELS: Record<FeatureStatus, string> = {
  online: "在线",
  building: "建设中",
  archived: "归档",
};

/** 入口只放行站内绝对路径与 http(s) 外链，其余协议（javascript:、data: 等）一律丢弃。 */
function entryHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function featureStatus(value: unknown): FeatureStatus | null {
  return value === "online" || value === "building" || value === "archived" ? value : null;
}

/** 功能卡：整卡可点，新标签页打开入口；状态同时给文字与颜色，颜色不单独承载信息。 */
export default function FeatureCard({ article }: { article: Article }) {
  const meta = article.meta ?? {};
  const href = entryHref(meta.entry_url);
  const isInternal = href !== null && href.startsWith("/") && !href.startsWith("//");
  const status = featureStatus(meta.status);
  const tech = Array.isArray(meta.tech)
    ? meta.tech.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  const description =
    typeof meta.description === "string" && meta.description
      ? meta.description
      : article.summary;

  const body = (
    <>
      <div className="feature-card__head">
        <h3 className="feature-card__title">{article.title}</h3>
        {status && (
          <span className={`feature-card__status feature-card__status--${status}`}>
            <span aria-hidden="true" className="feature-card__dot" />
            {STATUS_LABELS[status]}
          </span>
        )}
      </div>
      {description && <p className="feature-card__summary">{description}</p>}
      {tech.length > 0 && (
        <ul aria-label="技术栈" className="feature-card__tech">
          {tech.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
      {href && (
        <span className="feature-card__action">
          {isInternal ? "进入" : "打开"}
          <span aria-hidden="true"> →</span>
          {!isInternal && <span className="sr-only">（新标签页打开）</span>}
        </span>
      )}
    </>
  );

  if (!href) {
    return <article className="feature-card">{body}</article>;
  }

  if (isInternal) {
    return (
      <Link className="feature-card feature-card--link" href={href}>
        {body}
      </Link>
    );
  }

  return (
    <a
      className="feature-card feature-card--link"
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {body}
    </a>
  );
}
