import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteFrame } from "@/components/SiteFrame";
import { readPublicProject } from "@/server/catalog/request";
import { complexityLabels } from "@/server/catalog/service";

export const dynamic = "force-dynamic";
// Metadata never queries a private title or varies between absent/draft records.
export const metadata: Metadata = { title: "Anonymous project brief | CivicSpec", description: "A bounded, anonymous community project brief." };
export default async function PublicProjectPage({ params }: { params: Promise<{ opaqueSlug: string }> }) {
  const project = await readPublicProject((await params).opaqueSlug);
  if (!project) notFound();
  return <SiteFrame><article className="public-project">
    <Link className="secondary-button" href="/projects" prefetch={false}>Back to projects</Link>
    <header className="catalog-intro"><p className="eyebrow">{project.slug} · Anonymous project brief</p><h1>{project.title}</h1><p>{project.objective}</p></header>
    <dl className="public-project-facts"><div><dt>Complexity</dt><dd>{complexityLabels[project.complexity]}</dd></div><div><dt>Estimated effort</dt><dd>{project.hoursMin && project.hoursMax ? `${project.hoursMin}–${project.hoursMax} hours` : "Review the bounded scope"}</dd></div><div><dt>Category</dt><dd>{project.category || "Community tools"}</dd></div><div><dt>License</dt><dd>{project.license ?? "Confirm before assignment"}</dd></div></dl>
    <div className="public-project-sections">
      <section aria-labelledby="project-problem"><h2 id="project-problem">The problem</h2><p className="verbatim">{project.problem}</p></section>
      <section aria-labelledby="project-scope"><h2 id="project-scope">Scope and boundaries</h2><p className="verbatim">{project.scope}</p></section>
      <section aria-labelledby="project-criteria"><h2 id="project-criteria">Requirements and acceptance criteria</h2><p className="verbatim">{project.criteria}</p></section>
      <section aria-labelledby="project-stack"><h2 id="project-stack">Tech stack and starter template</h2><p className="verbatim">{project.stack || "Technology is described in the reviewed scope."}</p><p>{project.starterAvailable ? "An active, reviewed starter template is selected for this project." : "Starter template availability will be confirmed before assignment."} Repository access follows confirmed assignment.</p>{!!project.skills.length && <ul className="catalog-skills">{project.skills.map(skill => <li key={skill}>{skill}</li>)}</ul>}</section>
      <section aria-labelledby="project-dependencies"><h2 id="project-dependencies">Dependencies</h2><p className="verbatim">{project.dependencies || "No additional dependencies are listed."}</p></section>
      <section aria-labelledby="project-impact"><h2 id="project-impact">Community impact</h2><p className="verbatim">{project.impact}</p></section>
      <section aria-labelledby="project-participation"><h2 id="project-participation">Participation and handoff</h2><p>Participation is voluntary and free. Review the exact deliverables, maintenance, deployment, and handoff agreement before accepting an assignment.</p><p>{project.fixedDefectWindow ? "A fixed 14-calendar-day defect window covers the original acceptance criteria after completion." : "Builder responsibility ends at accepted completion. Additional requests require a new project."} No ongoing volunteer maintenance is assumed.</p></section>
    </div>
    <section className="catalog-callout" aria-labelledby="builder-next"><h2 id="builder-next">Build something useful</h2><p>Create an account and choose Builder during onboarding, or sign in to your workspace. Claiming and readiness checks will be available in a later pilot step; these links do not reserve a project.</p>
      <div className="landing-actions"><Link className="primary-button" href="/auth?mode=register&returnTo=%2Fapp">Join as a Builder</Link><Link className="secondary-button" href="/auth?returnTo=%2Fapp">Sign in to your workspace</Link></div>
    </section>
  </article></SiteFrame>;
}
