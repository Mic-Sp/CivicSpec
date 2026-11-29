import type { Metadata } from "next";
import Link from "next/link";
import { requireOwnerPage } from "@/server/discovery/owner-request";
import { publicationService } from "@/server/publication/request";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
export const metadata: Metadata = { title: "My child projects | CivicSpec", robots: { index: false, follow: false } };
export default async function OwnerProjects() {
  await requireOwnerPage("/app/owner/projects");
  const projects = await publicationService.ownerProjects();
  return <div className="owner-view"><h1>My child projects</h1><p>Each micro-project has its own specification, confirmation, and progress.</p>
    {!projects.length ? <p>No child micro-projects yet. Your reviewer can split a reviewed request into bounded projects.</p> : projects.map(project => <article className="workspace-panel" key={project.id}>
      <h2>{project.opaqueSlug}: {project.specifications[0]?.title ?? "Micro-project"}</h2><OwnerStatusBadge status={project.state} />
      <p>Specification version {project.specifications[0]?.versionNumber ?? "not yet saved"}</p>
      <Link className="secondary-button" href={`/app/projects/${encodeURIComponent(project.id)}/confirm`}>{project.state === "STAKEHOLDER_CONFIRMATION" ? "Confirm child specification" : "Inspect child specification"}</Link>
    </article>)}
  </div>;
}
