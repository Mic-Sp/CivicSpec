import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DecisionForm } from "@/components/acceptance/DecisionForm";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { acceptancePath } from "@/lib/acceptance";
import { deliveryAcceptance } from "@/server/acceptance/request";
import { AcceptanceUnavailable } from "@/server/acceptance/service";
import { requireOwnerPage } from "@/server/discovery/owner-request";
import { deliveryDecision } from "../../../../review/deliveries/actions";

export const metadata: Metadata = { title: "Review your deliverable | CivicSpec", robots: { index: false, follow: false } };
const formatDate = (date: Date) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date) + " UTC";

export default async function OwnerAcceptancePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await requireOwnerPage(acceptancePath(projectId));
  const project = await deliveryAcceptance.owner(projectId).catch((error: unknown) => {
    if (error instanceof AcceptanceUnavailable) notFound();
    throw error;
  });
  return <div className="builder-view">
    <header>
      <Link className="secondary-button" href="/app/owner/projects">Back to My projects</Link>
      <h1>{project.kind === "completed" ? "Project complete" : "Review your deliverable"}</h1>
      <p>{project.slug} · {project.title}</p>
    </header>
    {project.kind === "completed" ? <section className="workspace-panel" aria-labelledby="completed-delivery">
      <h2 id="completed-delivery">Completion confirmed</h2>
      <OwnerStatusBadge status="COMPLETED" />
      {project.completedAt && <p>Completed <time dateTime={project.completedAt.toISOString()}>{formatDate(project.completedAt)}</time></p>}
      <p>{project.defectWindowEndsAt ? <>The agreed window for defects in the original scope ends <time dateTime={project.defectWindowEndsAt.toISOString()}>{formatDate(project.defectWindowEndsAt)}</time>.</>
        : "The builder’s responsibility ended at completion."}</p>
      <Link className="secondary-button" href="/app/submissions/new">Start a new request</Link>
    </section> : <>
      <section className="workspace-panel" aria-labelledby="what-built">
        <h2 id="what-built">What was built</h2><p className="verbatim">{project.summary.whatBuilt}</p>
      </section>
      <section className="workspace-panel" aria-labelledby="how-review">
        <h2 id="how-review">How to try it</h2><p className="verbatim">{project.summary.howToReview}</p>
        <h3>What to look for</h3>
        <ol className="decision-outcomes">{project.summary.criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ol>
      </section>
      {project.pending ? <section className="workspace-panel" aria-labelledby="pending-completion">
        <h2 id="pending-completion">Acceptance recorded</h2>
        <p>We’re waiting to confirm that this version was integrated. You can retry completion.</p>
        <DecisionForm action={deliveryDecision.bind(null, "finish", user.id, projectId, project.version, null)} label="Retry completion" />
      </section> : <>
        <section className="workspace-panel" aria-labelledby="accept-deliverable">
          <h2 id="accept-deliverable">Accept this deliverable</h2>
          <DecisionForm action={deliveryDecision.bind(null, "accept", user.id, projectId, project.version, null)} label="Accept Deliverable">
            <label className="builder-claim-confirmation"><input type="checkbox" name="confirmed" value="yes" required />
              <span>I reviewed the deliverable and it meets the agreed outcomes.</span></label>
          </DecisionForm>
        </section>
        <section className="workspace-panel" aria-labelledby="revise-deliverable">
          <h2 id="revise-deliverable">Request a revision</h2>
          <p>Describe what still needs to work within the agreed scope. Use a new request for additional features.</p>
          <DecisionForm action={deliveryDecision.bind(null, "revise", user.id, projectId, project.version, null)} label="Request Revision">
            <label className="form-field">Revision notes<textarea name="note" required maxLength={1200} rows={4} /></label>
          </DecisionForm>
        </section>
      </>}
    </>}
  </div>;
}
