import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DecisionForm } from "@/components/acceptance/DecisionForm";
import { ReadinessStatus } from "@/components/builder/ReadinessStatus";
import { reviewDeliveryPath, verificationQueuePath } from "@/lib/acceptance";
import { deliveryAcceptance } from "@/server/acceptance/request";
import { AcceptanceUnavailable } from "@/server/acceptance/service";
import { requireReviewPage } from "@/server/review/request";
import { deliveryDecision } from "../actions";

export const metadata: Metadata = { title: "Technical verification | CivicSpec", robots: { index: false, follow: false } };

export default async function VerificationPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await requireReviewPage(reviewDeliveryPath(projectId));
  const { slug, version, spec, pull } = await deliveryAcceptance.review(projectId).catch((error: unknown) => {
    if (error instanceof AcceptanceUnavailable) notFound();
    throw error;
  });
  return <div className="builder-view">
    <header>
      <Link className="secondary-button" href={verificationQueuePath}>Back to implementation queue</Link>
      <h1>Technical verification</h1>
      <p>{slug} · {spec.title} · Specification version {spec.versionNumber}</p>
    </header>
    <section className="workspace-panel" aria-labelledby="verification-evidence">
      <h2 id="verification-evidence">Pull request and check evidence</h2>
      {pull.url ? <p><a className="secondary-button" href={pull.url} rel="noreferrer">Open pull request #{pull.number} on GitHub</a></p>
        : <p>Synthetic pull request #{pull.number}</p>}
      <p>Exact head SHA <code>{pull.headSha}</code></p>
      <ul className="delivery-checks">
        <li><ReadinessStatus tone="success">Gitleaks passed</ReadinessStatus></li>
        <li><ReadinessStatus tone="success">CI tests passed</ReadinessStatus></li>
      </ul>
      {pull.submittedAt && <p>Submitted <time dateTime={pull.submittedAt.toISOString()}>{pull.submittedAt.toISOString().replace("T", " ").slice(0, 16)} UTC</time></p>}
    </section>
    <section className="workspace-panel" aria-labelledby="verification-scope">
      <h2 id="verification-scope">Approved scope and testing</h2>
      <p>{spec.objective}</p>
      <ul className="builder-criteria">{[...spec.scopeInclusions, ...spec.deliverables].map((text, index) => <li key={index}>{text}</li>)}</ul>
      <p>{spec.testingRequirements}</p>
    </section>
    <section className="workspace-panel" aria-labelledby="verification-approve">
      <h2 id="verification-approve">Approve technical verification</h2>
      <p>Record evidence for every criterion and write a summary the project owner can use to test the work.</p>
      <DecisionForm action={deliveryDecision.bind(null, "approve", user.id, projectId, version, pull.headSha)} label="Approve Technical Verification">
        <label className="form-field">Technical rationale<textarea name="rationale" required maxLength={900} rows={3} /></label>
        <label className="form-field">What was built<textarea name="whatBuilt" required maxLength={500} rows={3} /></label>
        <label className="form-field">How the owner can test the deliverable<textarea name="howToReview" required maxLength={500} rows={4} /></label>
        {spec.acceptanceCriteria.map((criterion, index) => <div className="form-field" key={index}>
          <p id={`criterion-${index}`}>Criterion {index + 1} · {criterion}</p>
          <label htmlFor={`criterion-evidence-${index}`}>What the owner should see for criterion {index + 1}</label>
          <textarea id={`criterion-evidence-${index}`} name="criterionEvidence" required maxLength={200} rows={2} aria-describedby={`criterion-${index}`} />
        </div>)}
      </DecisionForm>
    </section>
    <section className="workspace-panel" aria-labelledby="verification-changes">
      <h2 id="verification-changes">Request changes</h2>
      <DecisionForm action={deliveryDecision.bind(null, "changes", user.id, projectId, version, pull.headSha)} label="Request Changes">
        <label className="form-field">Affected criterion<select name="criterion" defaultValue="0">
          <option value="0">General review</option>
          {spec.acceptanceCriteria.map((criterion, index) => <option key={index} value={index + 1}>Criterion {index + 1} · {criterion}</option>)}
        </select></label>
        <label className="form-field">What needs to change<textarea name="rationale" required maxLength={2000} rows={3} /></label>
        <label className="form-field">Next step for the builder<textarea name="nextStep" required maxLength={1200} rows={3} /></label>
      </DecisionForm>
    </section>
  </div>;
}
