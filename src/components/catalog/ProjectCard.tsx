import Link from "next/link";
import { ArrowRight, CodeXml } from "lucide-react";
import { complexityLabels, type PublicProject } from "@/server/catalog/service";

export function ProjectCard({ project, basePath = "/projects" }: { project: PublicProject; basePath?: string }) {
  const href = `${basePath}/${project.slug}`;
  return <article className="catalog-card" aria-labelledby={`card-${project.slug}`}>
    <div className="catalog-card-meta"><span className="eyebrow">{project.slug}</span><span>{complexityLabels[project.complexity]}</span></div>
    <h2 id={`card-${project.slug}`}><Link href={href} prefetch={false}>{project.title}</Link></h2>
    <p>{project.objective}</p>
    <p className="catalog-stack"><CodeXml size={20} aria-hidden="true" />{project.stack || "Technology described in the project scope"}</p>
    <p className="catalog-card-meta"><span>{project.category || "Community tools"}</span><span>{project.hoursMin && project.hoursMax ? `${project.hoursMin}–${project.hoursMax} estimated hours` : "Effort described in the project scope"}</span></p>
    <Link className="secondary-button" href={href} prefetch={false}>View {project.slug}<ArrowRight size={18} aria-hidden="true" /></Link>
  </article>;
}
