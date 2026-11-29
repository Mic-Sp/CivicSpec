import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { DiscoveryHistory } from "@/components/discovery/DiscoverySources";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { ReviewForm } from "@/components/review/ReviewForm";
import { PublicationWorkbench } from "@/components/review/PublicationWorkbench";
import { publicationService } from "@/server/publication/request";
import { PublicationUnavailable } from "@/server/publication/service";
import { notFound } from "next/navigation";
import { SpecificationEditor } from "@/components/review/SpecificationEditor";
import { modeNames } from "@/lib/discovery";
import type { ReviewDraftInput } from "@/lib/intake-review";
import { sectionKeys, sections } from "@/lib/project-profile";
import { requireReviewPage, reviewService, unavailableReviewPage } from "@/server/review/request";
import { reviewAction } from "../actions";

export const metadata: Metadata = { title: "Specification workbench | CivicSpec", robots: { index: false, follow: false } };

export default async function ReviewWorkbench({ params }: { params: Promise<{ submissionId: string }> }) {
  const { submissionId } = await params;
  const path = `/app/review/${encodeURIComponent(submissionId)}`;
  const user = await requireReviewPage(path);
  const data = await reviewService.read(submissionId).catch(unavailableReviewPage);
  const publication = await publicationService.read(submissionId).catch((error: unknown) => { if (error instanceof PublicationUnavailable) notFound(); throw error; });
  const spec = data.spec;
  const initial: ReviewDraftInput = {
    version: data.version, title: spec?.title ?? data.title.slice(0, 160),
    plainLanguageSummary: spec?.plainLanguageSummary ?? "",
    problemStatement: spec?.problemStatement ?? "", objective: spec?.objective ?? "", targetUsers: spec?.targetUsers ?? "",
    technicalStack: spec?.technicalStack ?? "", templateId: spec?.templateId ?? null,
    scopeInclusions: spec?.scopeInclusions ?? [], scopeExclusions: spec?.scopeExclusions ?? [],
    acceptanceCriteria: spec?.acceptanceCriteria ?? [], technicalConstraints: spec?.technicalConstraints ?? [],
    deliverables: spec?.deliverables ?? [], testingRequirements: spec?.testingRequirements ?? "",
    securityNotes: spec?.securityNotes ?? "", documentationReqs: spec?.documentationReqs ?? "",
    definitionOfDone: spec?.definitionOfDone ?? "",
    requirements: spec?.requirements.map(row => ({
      statement: row.statement, origin: row.constraintOrigin ?? "SOURCE",
      rationale: row.constraintRationale ?? "", sourceIds: row.sources.map(source => source.sourceRecordId),
    })) ?? [{ statement: "", origin: "SOURCE", rationale: "", sourceIds: [] }],
  };
  const available = data.sources.filter(source => source.content && source.authorRole === "STAKEHOLDER" && !source.supersededById);
  return <div className="review-workbench">
    <h1>{data.title}</h1>
    <div className="review-labels"><OwnerStatusBadge status={data.state} />
      {data.flag && <p className="planned-badge"><AlertCircle size={18} aria-hidden="true" />{data.flag}</p>}
    </div>
    <div className="owner-actions">
      <Link className="secondary-button" href="/app/review">Back to specification queue</Link>
      <a className="secondary-button" href="#specification-editor">Jump to specification</a>
      <a className="secondary-button" href="#stakeholder-context">Jump to context</a>
    </div>
    <div className="review-grid">
      <div className="review-context">
        <section className="workspace-panel" aria-labelledby="stakeholder-context">
          <h2 id="stakeholder-context" tabIndex={-1}>Stakeholder context</h2>
          <p>Owner eligibility <OwnerStatusBadge status={data.eligibility ?? "MISSING"} /></p>
          <h3>Living project profile</h3>
          <dl className="discovery-overview">
            {sectionKeys.map(section => {
              const claims = data.profile.claims.filter(claim => claim.section === section);
              return <div key={section}><dt>{sections[section]}</dt>
                <dd>{claims.length ? claims.map((claim, index) => <div key={index}>
                  <OwnerStatusBadge status={claim.status} /><p className="verbatim">{claim.statement}</p>
                  <div className="owner-actions">{claim.sourceIds.map(id => <a className="text-button" key={id} href={`#source-${id}`}>
                    View record {data.sources.find(source => source.id === id)?.sequenceNumber}
                  </a>)}</div>
                </div>) : <OwnerStatusBadge status="UNRESOLVED" />}</dd>
              </div>;
            })}
          </dl>
        </section>
        <DiscoveryHistory sources={data.sources} />
      </div>
      <div className="review-authoring">
        <section className="workspace-panel" aria-labelledby="specification-editor">
          <h2 id="specification-editor" tabIndex={-1}>Specification authoring</h2>
          <p>{spec ? `Latest saved draft · Version ${spec.versionNumber}` : "No specification draft saved yet."}</p>
          {!data.canSave && <p className="owner-notice">{data.hasChildren ? "Parent discovery is frozen after decomposition. Manage each child specification below." : "The owner must submit the request with verified noncommercial eligibility before a specification draft can be saved."}</p>}
          <SpecificationEditor initial={initial} disabled={!data.canSave}
            action={reviewAction.bind(null, "save", submissionId, user.id)}
            templates={data.templates}
            sources={available.map(source => ({
              id: source.id, sequenceNumber: source.sequenceNumber, label: `${modeNames[source.inputMode]} · ${source.questionText ?? "Owner answer"}`,
            }))} />
        </section>
        <section className="workspace-panel" aria-labelledby="clarify">
          <h2 id="clarify">Clarification</h2>
          {data.clarification && <p className="verbatim">Latest feedback: {data.clarification}</p>}
          {data.canClarify ? <ReviewForm label="Request clarification" action={reviewAction.bind(null, "clarify", submissionId, user.id)}>
            <input type="hidden" name="version" value={data.version} />
            <div className="form-field">
              <label htmlFor="clarification-feedback">Feedback for the owner</label>
              <textarea id="clarification-feedback" name="feedback" rows={4} required maxLength={1500} aria-describedby="clarify-help" />
              <p className="field-help" id="clarify-help">Describe what needs to be clarified. The owner will see this feedback and can update the request.</p>
            </div>
          </ReviewForm> : <p>{data.hasChildren ? "Parent discovery is frozen after decomposition." : "Waiting for the owner to update and resubmit the request."}</p>}
        </section>
      </div>
    </div>
    <PublicationWorkbench data={publication} actorId={user.id} />
  </div>;
}
