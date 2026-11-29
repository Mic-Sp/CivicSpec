import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOwnerPage } from "@/server/discovery/owner-request";
import { publicationService } from "@/server/publication/request";
import { PublicationUnavailable } from "@/server/publication/service";
import { publicationAction } from "@/app/app/(workspace)/review/publication-actions";
import { ReviewForm } from "@/components/review/ReviewForm";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
export const metadata: Metadata = { title: "Confirm child specification | CivicSpec", robots: { index: false, follow: false } };
export default async function ConfirmProject({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireOwnerPage(`/app/projects/${encodeURIComponent(id)}/confirm`);
  const item = await publicationService.ownerRead(id).catch((error: unknown) => { if (error instanceof PublicationUnavailable) notFound(); throw error; });
  const spec = item.specifications[0];
  return <div className="owner-view"><h1>{item.opaqueSlug}: Confirm child specification</h1><OwnerStatusBadge status={item.state} />
    {!spec ? <p>No child specification is available yet.</p> : <>
      <h2>{spec.title} · Version {spec.versionNumber}</h2><p>{spec.plainLanguageSummary}</p>
      <section className="workspace-panel"><h2>Scope and delivery</h2><h3>Approved requirements</h3><ul>{spec.requirements.map(req => <li key={req.code}>{req.code}: {req.statement}</li>)}</ul><p>Builder responsibility ends at completion. This workflow adds no ongoing obligation or defect window.</p><dl className="account-details">
        {([ ["In scope", spec.scopeInclusions.join("; ")], ["Out of scope", spec.scopeExclusions.join("; ")], ["Deliverables", spec.deliverables.join("; ")], ["Acceptance criteria", spec.acceptanceCriteria.join("; ")],
          ["Testing", spec.testingRequirements], ["Documentation", spec.documentationReqs], ["Definition of done", spec.definitionOfDone], ["License", item.licenseSpdx], ["Maintenance", item.maintenanceOwner], ["Deployment", item.deploymentPlan], ["Handoff and responsibility cutoff", item.handoffTerms] ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="verbatim">{value ?? "Not yet recorded"}</dd></div>)}
      </dl></section>
      {spec.ownerConfirmedAt ? <p className="owner-notice" role="status">You confirmed specification version {spec.versionNumber}. Each child progresses independently.</p> : item.state === "STAKEHOLDER_CONFIRMATION" && spec.techApprovedAt ? <ReviewForm label="Confirm this specification and terms" action={publicationAction.bind(null, "confirm", id, user.id)}>
        <input type="hidden" name="version" value={item.version} /><input type="hidden" name="specificationId" value={spec.id} />
        <label className="terms-choice"><input type="checkbox" name="accepted" required /><span>I confirm this exact scope, deliverables, acceptance criteria, license, maintenance, deployment, and handoff terms. Work is volunteer-first and free.</span></label>
      </ReviewForm> : <p>This specification is awaiting technical approval or is outside confirmation.</p>}
    </>}
    <Link className="secondary-button" href="/app/owner/projects">Back to my projects</Link>
  </div>;
}
