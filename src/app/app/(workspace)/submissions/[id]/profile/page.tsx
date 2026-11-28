import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OwnerClarification } from "@/components/discovery/OwnerClarification";
import { DiscoveryHistory } from "@/components/discovery/DiscoverySources";
import { DiscoveryUpdate } from "@/components/discovery/DiscoveryUpdate";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { sectionKeys, sectionQuestions, sections } from "@/lib/project-profile";
import { ownerCanEditDiscovery } from "@/lib/intake-review";
import { configuredDiscoveryProvider } from "@/server/ai/discovery-provider";
import { getCurrentUser } from "@/server/auth";
import { requireOwnerPage } from "@/server/discovery/owner-request";
import { SubmissionUnavailableError } from "@/server/discovery/owner-service";
import { claimReference, createProfileService } from "@/server/discovery/project-profile";
import { updateDiscovery } from "./actions";

export const metadata: Metadata = { title: "Living project profile | CivicSpec", robots: { index: false, follow: false } };

export default async function ProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/app/submissions/${encodeURIComponent(id)}`;
  await requireOwnerPage(`${path}/profile`);
  const view = await createProfileService(prisma, getCurrentUser).read(id).catch((error: unknown) => {
    if (error instanceof SubmissionUnavailableError) notFound();
    throw error;
  });
  const action = updateDiscovery.bind(null, id, view.accountId);
  const external = configuredDiscoveryProvider().external;
  const advisory = view.profile.advisory;
  return <div className="owner-view profile-view">
    <h1>Living project profile</h1>
    {view.state === "CLARIFICATION_REQUIRED" && <OwnerClarification id={id} accountId={view.accountId} />}
    <p>{view.title} · Revision {view.profileRevision || "not yet saved"}</p>
    <p>Interpretations are linked to the exact answers they came from. Review them before confirming or correcting anything.</p>
    <div className="owner-actions">
      <Link className="secondary-button" href={path}>Request overview</Link>
      {view.consent && <Link className="secondary-button" href={`${path}/interview`}>{view.editable ? "Resume discovery" : "Open discovery history"}</Link>}
    </div>
    {view.escalation && <p className="owner-notice" role="status">{view.escalation}</p>}
    {ownerCanEditDiscovery(view.state) && view.consent && <section className="workspace-panel" aria-labelledby="analysis-heading">
      <h2 id="analysis-heading">Discovery analysis</h2>
      <p>{external ? "Running analysis shares the saved discovery history and current profile with the configured AI provider, OpenAI." : "Offline analysis organizes your saved answers and suggests follow-up questions."}</p>
      {!view.verified && <p>Verify noncommercial eligibility before running analysis.</p>}
      <div className="owner-actions">
        {view.verified && <DiscoveryUpdate action={action} version={view.version} kind="analyze" label="Run discovery analysis" />}
        <DiscoveryUpdate action={action} version={view.version} kind="help" label="Request human help" />
      </div>
      {view.model && <p className="field-help">Analysis model {view.model}</p>}
      {advisory && <div>
        <h3>Recommendations for human review</h3>
        <dl className="account-details">
          <div><dt>Category</dt><dd>{advisory.category}</dd></div>
          <div><dt>Complexity</dt><dd>{advisory.complexity.toLowerCase()}</dd></div>
          <div><dt>Suggested next step</dt><dd>{advisory.outcome.toLowerCase().replaceAll("_", " ")}</dd></div>
        </dl>
        {advisory.candidateSlices.length > 0 && <ul className="profile-slices">{advisory.candidateSlices.map((slice, i) => <li key={i}>{slice}</li>)}</ul>}
      </div>}
      {external && view.verified && <p className="field-help">Current context limit is {env.AI_MAX_CONTEXT_TOKENS.toLocaleString("en-US")} tokens, including reserved output tokens.</p>}
    </section>}
    <div className="profile-section-grid">
      {sectionKeys.map(section => {
        const claims = view.profile.claims.filter(item => item.section === section);
        const followUp = view.profile.followUps.find(item => item.section === section);
        return <section key={section} className="workspace-panel" aria-labelledby={`section-${section}`}>
          <h2 id={`section-${section}`}>{sections[section]}</h2>
          {claims.length === 0 && <p><OwnerStatusBadge status="UNRESOLVED" /></p>}
          {claims.map((claim, i) => <article key={i} className="profile-claim">
            <OwnerStatusBadge status={claim.status} />
            <p className="verbatim">{claim.statement}</p>
            <div className="owner-actions">
              {claim.sourceIds.map(id => <a key={id} className="text-button" href={`#source-${id}`}>
                View source {view.sources.find(source => source.id === id)?.sequenceNumber}
              </a>)}
              {view.editable && ["PROPOSED", "INFERRED"].includes(claim.status) &&
                <DiscoveryUpdate action={action} version={view.version} kind="confirm" claim={claimReference(claim)} label="Confirm interpretation" />}
            </div>
          </article>)}
          {view.editable && <DiscoveryUpdate action={action} version={view.version} kind="correct" section={section}
            question={followUp?.question ?? sectionQuestions[section]} label={claims.length ? "Save correction" : "Save answer"} />}
        </section>;
      })}
    </div>
    {view.consent && <DiscoveryHistory sources={view.sources} />}
  </div>;
}
