import type { Metadata } from "next";
import Link from "next/link";
import { SiteFrame } from "@/components/SiteFrame";
import { ProjectCard } from "@/components/catalog/ProjectCard";
import { readCatalog } from "@/server/catalog/request";
import { catalogHref, complexityLabels, type CatalogParams } from "@/server/catalog/service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Browse projects | CivicSpec", description: "Explore anonymous, bounded community micro-projects and their reviewed technical scope." };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<CatalogParams> }) {
  const { projects, filters, hasNext } = await readCatalog(await searchParams);
  return <SiteFrame><div className="catalog-page">
    <header className="catalog-intro"><p className="eyebrow">Small scope. Useful work.</p><h1>Browse projects</h1>
      <p>Explore human-reviewed community opportunities. Each project has a bounded scope and an anonymous public brief.</p>
      <p className="field-help">These opportunities are open for public discovery. Builder readiness and availability will be checked before any future assignment. Claiming is not available in this pilot step.</p>
    </header>
    <form className="catalog-filters" action="/projects" method="get" aria-label="Filter projects">
      <div className="form-field"><label htmlFor="catalog-keyword">Keyword</label><input id="catalog-keyword" name="q" type="search" maxLength={100} defaultValue={filters.q} placeholder="For example, inventory" /></div>
      <div className="form-field"><label htmlFor="catalog-stack">Tech stack</label><input id="catalog-stack" name="stack" maxLength={80} defaultValue={filters.stack} placeholder="For example, TypeScript" /></div>
      <div className="form-field"><label htmlFor="catalog-category">Category</label><input id="catalog-category" name="category" maxLength={80} defaultValue={filters.category} placeholder="For example, community tools" /></div>
      <div className="form-field"><label htmlFor="catalog-complexity">Complexity</label><select id="catalog-complexity" name="complexity" defaultValue={filters.complexity}><option value="">All levels</option>{Object.entries(complexityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div className="catalog-filter-actions"><button className="primary-button" type="submit">Apply filters</button><Link className="secondary-button" href="/projects" prefetch={false}>Clear filters</Link></div>
    </form>
    {filters.error && <p className="catalog-notice" role="alert">{filters.error}</p>}
    <section aria-labelledby="catalog-results" className="catalog-results"><h2 id="catalog-results">{projects.length ? "Published opportunities" : "No matching projects"}</h2>
      {projects.length ? <><p className="field-help">{projects.length} {projects.length === 1 ? "project" : "projects"} on this page.</p><div className="catalog-grid">{projects.map(project => <ProjectCard key={project.slug} project={project} />)}</div></> : <p>Try another keyword, a broader tech stack, or clear your filters. New opportunities appear here as they become available.</p>}
      {(filters.page > 1 || hasNext) && <nav className="catalog-pagination" aria-label="Project result pages">
        {filters.page > 1 && <Link className="secondary-button" href={catalogHref(filters, filters.page - 1)} prefetch={false}>Previous page</Link>}
        <span>Page {filters.page}</span>{hasNext && <Link className="secondary-button" href={catalogHref(filters, filters.page + 1)} prefetch={false}>Next page</Link>}
      </nav>}
    </section>
  </div></SiteFrame>;
}
