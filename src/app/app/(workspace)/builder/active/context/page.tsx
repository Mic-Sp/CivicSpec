import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GovernanceDate } from "@/components/admin/GovernanceNavigation";
import { builderContextPath, builderDeliveryPath } from "@/lib/builder";
import { sections } from "@/lib/project-profile";
import { prisma } from "@/lib/prisma";
import { readAssignedContext } from "@/server/builder/assigned-context";
import { requireBuilderPage } from "@/server/builder/request";

export const metadata: Metadata = { title: "Assigned project context | CivicSpec", robots: { index: false, follow: false } };

export default async function BuilderContextPage() {
  const actor = await requireBuilderPage(builderContextPath);
  const context = await readAssignedContext(prisma, actor);
  if (!context) notFound();
  const { scope } = context;
  const lists = [
    ["In scope", scope.scopeInclusions], ["Out of scope", scope.scopeExclusions],
    ["Deliverables", scope.deliverables], ["Acceptance criteria", scope.acceptanceCriteria],
    ["Technical constraints", scope.technicalConstraints],
  ] as const;
  return <div className="governance-view">
    <header>
      <Link className="secondary-button" href={builderDeliveryPath}>Back to active delivery</Link>
      <h1>Assigned project context</h1>
      <p>{context.slug} · Approved specification version {scope.versionNumber}</p>
    </header>
    <section className="workspace-panel governance-view" aria-labelledby="assigned-owner">
      <h2 id="assigned-owner">Project owner</h2><p>{context.owner}</p>
      {context.organization && <p>{context.organization.legalName}{context.organization.websiteUrl ? ` · ${context.organization.websiteUrl}` : ""}</p>}
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="assigned-scope">
      <h2 id="assigned-scope">{scope.title}</h2>
      <p>{scope.problemStatement}</p><p>{scope.objective}</p><p>{scope.targetUsers}</p>
      {lists.map(([heading, items]) => items.length > 0 && <div key={heading}>
        <h3>{heading}</h3><ul className="governance-list">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
      </div>)}
      <dl className="governance-facts">
        <div><dt>Testing</dt><dd>{scope.testingRequirements}</dd></div>
        <div><dt>Documentation</dt><dd>{scope.documentationReqs}</dd></div>
        <div><dt>Definition of done</dt><dd>{scope.definitionOfDone}</dd></div>
      </dl>
      {context.requirements.length > 0 && <div><h3>Requirements and evidence</h3><ul className="governance-list">
        {context.requirements.map((requirement, index) => <li key={index}><p><strong>{requirement.code}</strong> {requirement.statement}</p>
          <div className="governance-actions">{requirement.sourceIds.map(id => <a href={`#source-${id}`} className="governance-link" key={id}>Source {id}</a>)}</div>
        </li>)}
      </ul></div>}
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="assigned-profile">
      <h2 id="assigned-profile">Living Project Profile</h2>
      {context.profile.length ? <ul className="governance-list">{context.profile.map((claim, index) => <li key={index}>
        <h3>{sections[claim.section]}</h3><p>{claim.statement}</p><p className="field-help">{claim.status}</p>
      </li>)}</ul> : <p>No confirmed profile entries have verified sources for this specification.</p>}
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="assigned-sources">
      <h2 id="assigned-sources">Original discovery records</h2>
      {context.sources.length ? <ol className="governance-list">{context.sources.map(source => <li id={`source-${source.id}`} key={source.id} tabIndex={-1}>
        <h3>{source.inputMode === "CHAT" ? "Chat" : "Guided form"} response</h3>
        <p className="field-help">Source {source.id} · <GovernanceDate date={new Date(source.createdAt)} /></p>
        {source.questionText && <p>{source.questionText}</p>}
        <p className="verbatim">{source.content ?? "This record has been redacted."}</p>
      </li>)}</ol> : <p>No source records are linked to the approved specification.</p>}
    </section>
  </div>;
}
