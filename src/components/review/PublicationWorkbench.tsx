import { publicationAction } from "@/app/app/(workspace)/review/publication-actions";
import { readinessKeys, readinessLabels, type ChildInput } from "@/server/publication/validation";
import type { createPublicationService } from "@/server/publication/service";
import { ChildSpecificationForm } from "./ChildSpecificationForm";
import { ReviewForm } from "./ReviewForm";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";

type Data = Awaited<ReturnType<ReturnType<typeof createPublicationService>["read"]>>;
export function PublicationWorkbench({ data, actorId }: { data: Data; actorId: string }) {
  const { source, submission, templates } = data;
  return <section className="publication-workbench" aria-labelledby="decomposition-heading">
    <h2 id="decomposition-heading">Child micro-projects and publication</h2>
    <p>Each child has its own bounded specification, owner confirmation, anonymous preview, repository controls, and readiness sign-off.</p>
    {!source ? <p>Save the parent specification before creating a child.</p> : <details className="workspace-panel"><summary>Create a bounded child micro-project</summary>
      <ChildSpecificationForm key={submission.version} submissionVersion={submission.version} specificationId={source.id}
        requirements={source.requirements} templates={templates} action={publicationAction.bind(null, "create", submission.id, actorId)}
        initial={{ technicalStack: source.technicalStack ?? "", testingRequirements: source.testingRequirements, securityNotes: source.securityNotes,
          documentationReqs: source.documentationReqs, definitionOfDone: source.definitionOfDone }} />
    </details>}
    {data.children.map(item => {
      const spec = item.specifications[0]; const profile = item.anonymousProfile;
      const closed = !["DRAFT", "SPECIFICATION_REVIEW", "STAKEHOLDER_CONFIRMATION", "APPROVED"].includes(item.state);
      const initial: Partial<ChildInput> = spec ? {
        title: spec.title, plainLanguageSummary: spec.plainLanguageSummary, scopeInclusions: spec.scopeInclusions, scopeExclusions: spec.scopeExclusions,
        deliverables: spec.deliverables, acceptanceCriteria: spec.acceptanceCriteria, technicalStack: spec.technicalStack ?? "", testingRequirements: spec.testingRequirements,
        securityNotes: spec.securityNotes, documentationReqs: spec.documentationReqs, definitionOfDone: spec.definitionOfDone,
        templateId: item.templateId ?? "", category: item.category, requiredSkills: item.requiredSkills, complexity: item.complexity,
        estimatedHoursMin: item.estimatedHoursMin ?? undefined, estimatedHoursMax: item.estimatedHoursMax ?? undefined,
        maintenanceOwner: item.maintenanceOwner ?? "", deploymentPlan: item.deploymentPlan ?? "", handoffTerms: item.handoffTerms ?? "",
        licenseSpdx: item.licenseSpdx as ChildInput["licenseSpdx"], requirementIds: spec.requirements.map(req => req.derivedFromId!).filter(Boolean),
      } : {};
      const hidden = <input type="hidden" name="version" value={item.version} />;
      const anonymousFields = [
        ["publicTitle", "Anonymous title", profile?.publicTitle], ["sanitizedProblem", "Anonymous problem", profile?.sanitizedProblem],
        ["sanitizedObjective", "Anonymous objective", profile?.sanitizedObjective], ["sanitizedScope", "Anonymous scope", profile?.sanitizedScope],
        ["sanitizedCriteria", "Anonymous acceptance criteria", profile?.sanitizedCriteria], ["communityImpact", "Anonymous community impact", profile?.communityImpact],
        ["dependenciesSummary", "Anonymous dependencies", profile?.dependenciesSummary], ["technicalStack", "Anonymous technical stack", profile?.technicalStack || spec?.technicalStack],
        ["publicCategory", "Anonymous category", profile?.publicCategory || item.category], ["publicSkills", "Anonymous skills (one per line)", (profile?.publicSkills.length ? profile.publicSkills : item.requiredSkills).join("\n")],
      ] as const;
      return <article id={`child-${item.id}`} key={item.id} className="workspace-panel publication-child" aria-labelledby={`child-title-${item.id}`}>
        <h3 id={`child-title-${item.id}`}>{item.opaqueSlug}: {spec?.title ?? "Micro-project"}</h3>
        <OwnerStatusBadge status={item.state} /><p>Specification version {spec?.versionNumber ?? "unavailable"} · Project revision {item.version}</p>
        {spec && <><p>{spec.plainLanguageSummary}</p><dl className="account-details"><div><dt>In scope</dt><dd>{spec.scopeInclusions.join("; ")}</dd></div><div><dt>Out of scope</dt><dd>{spec.scopeExclusions.join("; ")}</dd></div><div><dt>Deliverables</dt><dd>{spec.deliverables.join("; ")}</dd></div><div><dt>Acceptance criteria</dt><dd>{spec.acceptanceCriteria.join("; ")}</dd></div></dl>
          <ul>{spec.requirements.map(req => <li key={req.id}>{req.code}: {req.statement} · {req.status} · {req.constraintOrigin ? "Justified constraint" : `${req.sources.length} source links`}</li>)}</ul>
        </>}
        {closed ? <p>{item.state === "PUBLISHED" ? "Published into phased routing. The private repository and stakeholder context remain restricted." : "This child is frozen or closed."}</p> : <>
          {source && <details><summary>Revise this child specification</summary><p>A revision preserves previous wording and requires renewed technical approval, owner confirmation, anonymous review, and readiness sign-off.</p>
            <ChildSpecificationForm submissionVersion={submission.version} specificationId={source.id} version={item.version} requirements={source.requirements} templates={templates} initial={initial}
              action={publicationAction.bind(null, "revise", item.id, actorId)} />
          </details>}
          <details open><summary>Anonymous public profile</summary>
            <p>Remove names, organizations, contact details, locations, URLs, and identifying operational clues. Automated checks supplement your review of indirect identity clues.</p>
            {spec?.ownerConfirmedAt ? <p>The owner confirmed this revision. Revise the child before changing its anonymous scope.</p> : <ReviewForm action={publicationAction.bind(null, "anonymous", item.id, actorId)} label="Validate and save anonymous profile">
              {hidden}{anonymousFields.map(([name, label, value]) => <div className="form-field" key={name}><label htmlFor={`${item.id}-${name}`}>{label}</label><textarea id={`${item.id}-${name}`} name={name} rows={2} required maxLength={name === "sanitizedScope" || name === "sanitizedCriteria" ? 1600 : 1200} defaultValue={value ?? ""} /></div>)}
              <input type="hidden" name="complexity" value={item.complexity} /><input type="hidden" name="estimatedHoursMin" value={item.estimatedHoursMin ?? ""} /><input type="hidden" name="estimatedHoursMax" value={item.estimatedHoursMax ?? ""} />
              <p>Complexity {item.complexity.toLowerCase()} · {item.estimatedHoursMin}–{item.estimatedHoursMax} estimated hours. Change technical metadata through a child revision.</p>
            </ReviewForm>}
            {profile && <section aria-labelledby={`preview-${item.id}`}><h4 id={`preview-${item.id}`}>Saved anonymous preview</h4><h5>{profile.publicTitle}</h5>
              {[profile.sanitizedProblem, profile.sanitizedObjective, profile.sanitizedScope, profile.sanitizedCriteria, profile.communityImpact, profile.dependenciesSummary, profile.technicalStack].map((text, i) => <p className="verbatim" key={i}>{text}</p>)}
            </section>}
          </details>
          {!spec?.techApprovedAt && <ReviewForm label="Approve child specification" action={publicationAction.bind(null, "approve", item.id, actorId)}>
            {hidden}<label className="terms-choice"><input type="checkbox" name="reviewed" required /><span>I reviewed semantic source support, justified constraints, feasibility, and pilot risk suitability for this bounded child.</span></label>
            <div className="form-field"><label htmlFor={`approval-${item.id}`}>Technical approval rationale</label><textarea id={`approval-${item.id}`} name="rationale" required maxLength={1500} rows={2} /></div>
          </ReviewForm>}
          {spec?.techApprovedAt && <p>{spec.ownerConfirmedAt ? "Owner confirmed this exact revision." : "Waiting for the owner to confirm this exact revision."} Confirmation is available in the owner’s project tasks.</p>}
          <details><summary>Verify private repository controls</summary><p>Create the private <strong>{item.opaqueSlug.toLowerCase()}-workspace</strong> repository from {item.template?.displayName ?? "the selected active template"}. Verification checks GitHub directly, including the versioned security workflow, private forks, read-only base permissions, authorized writers, license, and runbook.</p>
            <p>{item.repository?.verifiedAt ? `Last verified ${item.repository.verifiedAt.toISOString()}` : "Repository controls are not yet verified."}</p>
            <ReviewForm label="Verify repository controls" action={publicationAction.bind(null, "repository", item.id, actorId)}>{hidden}</ReviewForm>
          </details>
          <details><summary>Mandatory readiness checklist</summary>
            <ReviewForm label="Sign off readiness" action={publicationAction.bind(null, "signoff", item.id, actorId)}>
              {hidden}{readinessKeys.map(key => <fieldset key={key}><legend>{readinessLabels[key]}</legend>
                <p>{key === "reviewerCapacityBooked" ? "Record the reserved reviewer and capacity agreement below." : item.checks.flags[key] ? "Server prerequisite satisfied." : "Server prerequisite is still blocked."}</p>
                <label className="terms-choice"><input type="checkbox" name={key} required /><span>I verified this readiness item.</span></label>
                <div className="form-field"><label htmlFor={`${item.id}-${key}`}>{readinessLabels[key]} — evidence</label><textarea id={`${item.id}-${key}`} name={`${key}Evidence`} rows={2} required maxLength={700} /></div>
              </fieldset>)}
            </ReviewForm>
            {item.readinessCheck?.signedOffAt && <p>Readiness signed for project revision {item.readinessCheck.signedRevision}. Any prerequisite change blocks publication until renewed sign-off.</p>}
          </details>
          <details><summary>Publish with sequential routing</summary><p>Routing durations require an explicit reviewed policy. No default durations are assumed.</p>
            <ReviewForm label="Publish child project" action={publicationAction.bind(null, "publish", item.id, actorId)}>{hidden}
              <div className="form-field"><label htmlFor={`mission-${item.id}`}>Mission priority window (hours)</label><input id={`mission-${item.id}`} name="missionHours" type="number" required min={1} max={720} /></div>
              <div className="form-field"><label htmlFor={`partner-${item.id}`}>Following partner window (hours)</label><input id={`partner-${item.id}`} name="partnerHours" type="number" required min={1} max={720} /></div>
              <div className="form-field"><label htmlFor={`policy-${item.id}`}>Approved routing policy rationale</label><textarea id={`policy-${item.id}`} name="rationale" required rows={2} maxLength={700} /></div>
            </ReviewForm>
          </details>
          <ReviewForm label="Cancel unpublished child" action={publicationAction.bind(null, "cancel", item.id, actorId)}>{hidden}</ReviewForm>
        </>}
      </article>;
    })}
  </section>;
}
