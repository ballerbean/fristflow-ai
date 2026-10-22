import Link from "next/link";

interface Props {
  page: number;
  total: number;
  pageSize: number;
  basePath: string;
  query?: Record<string, string>;
}

export default function Pagination({ page, total, pageSize, basePath, query = {} }: Props) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const qs = (nextPage: number) => {
    const params = new URLSearchParams({ ...query, page: String(nextPage) });
    return `${basePath}?${params.toString()}`;
  };

  return (
    <nav className="pagination" aria-label="分页">
      {page > 1 ? (
        <Link className="pagination__link" href={qs(page - 1)}>
          上一页
        </Link>
      ) : (
        <span className="pagination__link pagination__link--disabled">上一页</span>
      )}
      <span className="pagination__status">
        {page} / {totalPages}
      </span>
      {page < totalPages ? (
        <Link className="pagination__link" href={qs(page + 1)}>
          下一页
        </Link>
      ) : (
        <span className="pagination__link pagination__link--disabled">下一页</span>
      )}
    </nav>
  );
}
