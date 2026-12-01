import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ProjectCard } from "@/components/catalog/ProjectCard";
import { builderProjectsPath } from "@/lib/builder";
import { builderClaims, requireBuilderPage } from "@/server/builder/request";

export const metadata: Metadata = { title: "Builder projects | CivicSpec" };

export default async function BuilderProjectsPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  await requireBuilderPage(builderProjectsPath);
  const { page } = await searchParams;
  const number = typeof page === "string" && /^\d{1,4}$/.test(page) ? Math.max(1, Number(page)) : 1;
  return <div className="builder-view">
    <header><h1>Builder projects</h1><p className="workspace-introduction">Review available micro-projects or manage your current claim.</p></header>
    <Suspense fallback={<p role="status">Loading Builder projects…</p>}><Opportunities page={number} /></Suspense>
  </div>;
}

async function Opportunities({ page }: { page: number }) {
  const { assignment, ready, projects, hasNext } = await builderClaims.list(page);
  if (assignment) return <section className="workspace-panel" aria-labelledby="active-project">
    <h2 id="active-project">Your active claim</h2>
    <p>{assignment.slug} · {assignment.title}</p>
    <Link href={`${builderProjectsPath}/${assignment.slug}`} className="primary-button" prefetch={false}>Manage claim</Link>
  </section>;
  if (!ready) return <section className="workspace-panel" aria-labelledby="claim-readiness">
    <h2 id="claim-readiness">Check your readiness</h2>
    <p>You need a verified GitHub handle, a completed calibration prerequisite, and an open claim slot.</p>
    <Link href="/app/builder" className="primary-button">Review Builder readiness</Link>
  </section>;
  return <section aria-labelledby="opportunities">
    <h2 id="opportunities">Available opportunities</h2>
    {projects.length ? <div className="catalog-grid">
      {projects.map(project => <ProjectCard key={project.slug} project={project} basePath={builderProjectsPath} />)}
    </div> : <p>No opportunities are available right now. Check back later.</p>}
    {(page > 1 || hasNext) && <nav aria-label="Opportunity pages" className="catalog-pagination">
      {page > 1 && <Link className="secondary-button" href={`${builderProjectsPath}?page=${page - 1}`} prefetch={false}>Previous page</Link>}
      {hasNext && <Link className="secondary-button" href={`${builderProjectsPath}?page=${page + 1}`} prefetch={false}>Next page</Link>}
    </nav>}
  </section>;
}
