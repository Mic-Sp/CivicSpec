import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProjectClaimForm } from "@/components/builder/ProjectClaimForm";
import { ReadinessStatus } from "@/components/builder/ReadinessStatus";
import { ProjectBrief } from "@/components/catalog/ProjectBrief";
import { builderDeliveryPath, builderProjectsPath } from "@/lib/builder";
import { builderClaims, requireBuilderPage } from "@/server/builder/request";
import { projectClaimAction } from "../actions";

export const metadata: Metadata = { title: "Builder project | CivicSpec" };

export default async function BuilderProjectPage({ params }: { params: Promise<{ opaqueSlug: string }> }) {
  const { opaqueSlug } = await params;
  const user = await requireBuilderPage(builderProjectsPath);
  const entry = await builderClaims.detail(opaqueSlug);
  if (!entry) notFound();

  if (entry.kind === "assignment") {
    const { assignment } = entry;
    return <div className="builder-view">
      <header>
        <Link className="secondary-button" href={builderProjectsPath} prefetch={false}>Back to Builder projects</Link>
        <h1>{assignment.title}</h1>
        <p className="workspace-introduction">{assignment.slug}{assignment.specificationVersion ? ` · Specification version ${assignment.specificationVersion}` : ""}</p>
      </header>
      <section className="workspace-panel" aria-labelledby="claim-status">
        <h2 id="claim-status">Claim confirmed</h2>
        <p><ReadinessStatus tone={assignment.repositoryReady ? "success" : "warning"}>
          {assignment.repositoryReady ? "Repository access verified" : "Repository setup pending"}
        </ReadinessStatus></p>
        {!assignment.repositoryReady && <p>You have an active assignment. Wait for repository access before starting implementation.</p>}
        <Link className="primary-button" href={builderDeliveryPath}>Open active delivery</Link>
      </section>
      <section className="workspace-panel" aria-labelledby="release-claim">
        <h2 id="release-claim">Release your claim</h2>
        <p>You can withdraw at any time without a fee. Assignment access ends when you release the claim. The project can return to the pool once any repository access has been removed.</p>
        <ProjectClaimForm action={projectClaimAction.bind(null, "release", assignment.slug, assignment.id, user.id)}
          label="Release claim" confirmation="I want to release this claim." />
      </section>
    </div>;
  }

  const { project } = entry;
  return <article className="public-project builder-project-brief">
    <Link className="secondary-button" href={builderProjectsPath} prefetch={false}>Back to Builder projects</Link>
    <ProjectBrief project={project} starter={project.starter} />
    <section className="workspace-panel" aria-labelledby="claim-project">
      <h2 id="claim-project">Claim this micro-project</h2>
      <p>Claiming uses your one active slot. A verified GitHub handle and a completed calibration prerequisite are required. Repository setup follows confirmation.</p>
      <ProjectClaimForm action={projectClaimAction.bind(null, "claim", project.slug, project.version, user.id)}
        label="Claim project" confirmation="I reviewed the scope, acceptance criteria, and participation terms." />
    </section>
  </article>;
}
