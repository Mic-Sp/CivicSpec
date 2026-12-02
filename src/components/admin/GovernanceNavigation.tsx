import Link from "next/link";

export function GovernancePagination({ page, hasNext, href }: {
  page: number; hasNext: boolean; href: (page: number) => string;
}) {
  if (page === 1 && !hasNext) return null;
  return <nav aria-label="Results pagination" className="governance-actions">
    {page > 1 && <Link className="secondary-button" href={href(page - 1)}>Previous page</Link>}
    <span>Page {page}</span>
    {hasNext && <Link className="secondary-button" href={href(page + 1)}>Next page</Link>}
  </nav>;
}

export function governanceHref(path: string, values: Record<string, string>, page?: number) {
  const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
  if (page && page > 1) query.set("page", String(page));
  return query.size ? `${path}?${query}` : path;
}

export function GovernanceDate({ date }: { date: Date }) {
  const iso = date.toISOString();
  return <time dateTime={iso}>{iso.slice(0, 16).replace("T", " ")} UTC</time>;
}
