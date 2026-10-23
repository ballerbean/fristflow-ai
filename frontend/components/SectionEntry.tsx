import Link from "next/link";

interface Props {
  title: string;
  description: string;
  count: number;
  href: string;
  index: string;
}

export default function SectionEntry({ title, description, count, href, index }: Props) {
  return (
    <Link className="section-entry" href={href}>
      <span className="section-entry__index" aria-hidden="true">{index}</span>
      <span className="section-entry__content">
        <span className="section-entry__title">{title}</span>
        <span className="section-entry__description">{description}</span>
      </span>
      <span className="section-entry__aside">
        <span className="section-entry__count u-label-cjk">
          <span className="section-entry__count-value">{count}</span>
          <span className="section-entry__count-unit">篇</span>
        </span>
        <span className="section-entry__arrow" aria-hidden="true">→</span>
      </span>
    </Link>
  );
}