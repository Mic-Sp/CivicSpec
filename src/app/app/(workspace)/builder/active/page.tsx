import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryForm, RefreshDelivery } from "@/components/builder/DeliveryForm";
import { ReadinessStatus } from "@/components/builder/ReadinessStatus";
import { builderContextPath, builderDeliveryPath, builderProjectsPath } from "@/lib/builder";
import { requireBuilderPage } from "@/server/builder/request";
import { builderDelivery } from "@/server/github/delivery-request";
import { deliveryAction } from "./actions";

export const metadata: Metadata = { title: "Active delivery | CivicSpec" };

const checkTone = { PENDING: "warning", FAILED: "error", PASSED: "success" } as const;
const checkLabel = { PENDING: "Pending", FAILED: "Failed", PASSED: "Passed" } as const;

export default async function ActiveDeliveryPage() {
  const user = await requireBuilderPage(builderDeliveryPath);
  const delivery = await builderDelivery.read();
  const cleanup = delivery ? null : await builderDelivery.pendingCleanup();
  const pull = delivery?.pull;
  return <div className="builder-view">
    <header><h1>Active delivery</h1><p className="workspace-introduction">Set up your private fork and verify your current revision.</p></header>
    {delivery ? <>
      <section className="workspace-panel builder-summary" aria-labelledby="delivery-assignment">
        <h2 id="delivery-assignment">{delivery.title}</h2>
        <p>{delivery.slug}{delivery.specificationVersion ? ` · Specification version ${delivery.specificationVersion}` : ""}</p>
        <div className="governance-actions">
          <Link className="secondary-button" href={`${builderProjectsPath}/${delivery.slug}`}>Manage claim</Link>
          {delivery.specificationVersion && <Link className="secondary-button" href={builderContextPath} prefetch={false}>Open approved project context</Link>}
        </div>
      </section>
      {delivery.changeFeedback && <section className="workspace-panel" aria-labelledby="delivery-revision">
        <h2 id="delivery-revision">Changes requested</h2>
        <p className="verbatim">{delivery.changeFeedback}</p>
      </section>}
      <section className="workspace-panel" aria-labelledby="delivery-fork">
        <h2 id="delivery-fork">Private fork</h2>
        {delivery.fork ? <>
          <p><ReadinessStatus tone="success">{delivery.synthetic ? "Synthetic fork ready" : "Private fork verified"}</ReadinessStatus></p>
          <p>Make changes in your fork and open a pull request against upstream <code>main</code>. Upstream access is read-only.</p>
          {delivery.fork.url && <a className="secondary-button" href={delivery.fork.url} rel="noreferrer">Open private fork on GitHub</a>}
        </> : delivery.setupAvailable ? <>
          <p>{delivery.synthetic ? "This local exercise uses a synthetic repository and simulated read-only upstream access."
            : "Accept the GitHub invitation for read-only access. Create a private fork in your personal account, then check setup to link it."}</p>
          {delivery.upstreamUrl && <p><a className="secondary-button" href={delivery.upstreamUrl} rel="noreferrer">Open assigned upstream on GitHub</a></p>}
          <DeliveryForm action={deliveryAction.bind(null, "setup", user.id, delivery.id, null)}
            label={delivery.upstreamUrl ? "Check fork setup" : "Set up private fork"} />
        </> : <p>Repository setup is waiting for live GitHub provisioning.</p>}
      </section>
      {delivery.fork && <section className="workspace-panel" aria-labelledby="delivery-pr">
        <h2 id="delivery-pr">Pull request</h2>
        {pull ? <>
          <RefreshDelivery />
          <p>{pull.url ? <a className="secondary-button" href={pull.url} rel="noreferrer">View pull request #{pull.number} on GitHub</a>
            : `Synthetic pull request #${pull.number}`}</p>
          <p>Current head <code>{pull.headSha}</code></p>
          {pull.state !== "OPEN" || pull.draft ? <p>Open the pull request and mark it ready for review before submitting.</p> : null}
          <dl className="delivery-checks">
            <div><dt>Gitleaks</dt><dd><ReadinessStatus tone={checkTone[pull.gitleaks]}>{checkLabel[pull.gitleaks]}</ReadinessStatus></dd></div>
            <div><dt>CI tests</dt><dd><ReadinessStatus tone={checkTone[pull.ci]}>{checkLabel[pull.ci]}</ReadinessStatus></dd></div>
          </dl>
          {pull.gitleaks === "FAILED" && <p>Remove the flagged credentials from the commits, then push a clean revision and sync the checks.</p>}
          {pull.ci === "FAILED" && <p>Fix the failing tests, push a new revision, and sync the checks.</p>}
        </> : <p>{delivery.synthetic ? "For local testing, enter 1 for passing checks, 2 for a failed secret scan, or 3 for failing tests." : "Enter the number of the pull request from your private fork."}</p>}
        <DeliveryForm key={pull ? "sync" : "register"} action={deliveryAction.bind(null, "sync", user.id, delivery.id, null)}
          label={pull ? "Sync pull request" : "Register pull request"} numberField={!pull} />
      </section>}
      {pull && <section className="workspace-panel" aria-labelledby="delivery-submit">
        <h2 id="delivery-submit">Submit for verification</h2>
        {pull.submitted ? <p role="status"><ReadinessStatus tone="success">Submitted for verification</ReadinessStatus></p>
          : pull.canSubmit ? <DeliveryForm action={deliveryAction.bind(null, "submit", user.id, delivery.id, pull.headSha)} label="Submit Deliverable for Verification" />
            : <><p>Gitleaks and CI tests must both pass on the current head before you can submit.</p>
              <button className="secondary-button" type="button" disabled>Submit Deliverable for Verification</button></>}
      </section>}
    </> : <section className="workspace-panel" aria-labelledby="delivery-empty">
      <h2 id="delivery-empty">No active assignment</h2>
      {cleanup && <div>
        <p>Repository access cleanup is pending for a previous claim.</p>
        <DeliveryForm action={deliveryAction.bind(null, "revoke", user.id, cleanup.id, null)} label="Retry repository cleanup" />
      </div>}
      <Link className="primary-button" href={builderProjectsPath}>Browse Builder projects</Link>
    </section>}
  </div>;
}
