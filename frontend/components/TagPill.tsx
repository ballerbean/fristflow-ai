import Link from "next/link";

export default function TagPill({ name, slug }: { name: string; slug: string }) {
  return (
    <Link className="tag-pill u-label-cjk" href={`/tags/${slug}`}>
      #{name}
    </Link>
  );
}
