import Link from "next/link";

interface Props {
  title?: string;
  description?: string;
  actionHref?: string;
  actionLabel?: string;
}

export default function EmptyState({
  title = "暂无公开内容",
  description = "内容发布后会在这里出现。",
  actionHref,
  actionLabel,
}: Props) {
  return (
    <div className="empty-state">
      <p className="empty-state__title">{title}</p>
      <p className="empty-state__description">{description}</p>
      {actionHref && actionLabel && (
        <Link className="empty-state__action" href={actionHref}>
          {actionLabel}
        </Link>
      )}
    </div>
  );
}
