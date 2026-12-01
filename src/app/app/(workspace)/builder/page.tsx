import Link from "next/link";
import { Suspense } from "react";
import { BuilderForm } from "@/components/builder/BuilderForm";
import { ReadinessStatus } from "@/components/builder/ReadinessStatus";
import { builderProjectsPath, calibrationLabels } from "@/lib/builder";
import { builderService, localBuilderSandbox, requireBuilderPage } from "@/server/builder/request";

export default async function BuilderReadinessPage() {
  const user = await requireBuilderPage("/app/builder");
  return <Suspense fallback={<p role="status">Loading Builder readiness…</p>}><Readiness userId={user.id} /></Suspense>;
}

async function Readiness({ userId }: { userId: string }) {
  const { github, assignmentAvailable, calibration, readyToClaim } = await builderService.read();
  const calibrationComplete = calibration.status === "PASSED" || calibration.status === "BYPASSED";
  const calibrationLink = calibration.status === "PASSED" ? "View calibration result"
    : calibration.status === "BYPASSED" ? "Try optional calibration"
      : calibration.status === "IN_PROGRESS" ? "Continue calibration" : "Open calibration challenge";

  return <div className="builder-view">
    <header>
      <h1>Builder readiness</h1>
      <p className="workspace-introduction">Check the prerequisites for taking on a CivicSpec micro-project.</p>
    </header>
    <section className="workspace-panel builder-summary" aria-labelledby="readiness-summary-heading">
      <h2 id="readiness-summary-heading">{readyToClaim ? "Ready to claim" : "Readiness incomplete"}</h2>
      <p>{readyToClaim
        ? "Your readiness checks are complete. Individual opportunities have their own availability and requirements."
        : "You need a verified GitHub handle, a completed calibration prerequisite, and an open claim slot."}</p>
      {(readyToClaim || !assignmentAvailable) && <Link href={builderProjectsPath} className="primary-button">
        {assignmentAvailable ? "Browse projects" : "Manage your claim"}
      </Link>}
    </section>
    <section aria-labelledby="readiness-checklist-heading">
      <h2 id="readiness-checklist-heading">Readiness checklist</h2>
      <ul className="status-card-grid builder-checklist">
        <li className="workspace-panel">
          <h3>GitHub account</h3>
          <p><ReadinessStatus tone={github.verified ? "success" : "warning"}>{github.verified ? "Verified" : "Verification required"}</ReadinessStatus></p>
          {github.handle && <p><strong>@{github.handle}</strong>{github.simulated && localBuilderSandbox ? " · Local test account" : ""}</p>}
          {!github.verified && (localBuilderSandbox ? <BuilderForm mode="bind" userId={userId} />
            : <p>GitHub verification is required for project participation. Account connection will be available in a future update.</p>)}
        </li>
        <li className="workspace-panel">
          <h3>Active claim slot</h3>
          <p><ReadinessStatus tone={assignmentAvailable ? "success" : "warning"}>{assignmentAvailable ? "Available" : "Occupied"}</ReadinessStatus></p>
          <p>{assignmentAvailable ? "You can take on one active project at a time." : "Your current assignment uses your one active project slot."}</p>
        </li>
        <li className="workspace-panel">
          <h3>Sandbox Calibration</h3>
          <p><ReadinessStatus tone={calibrationComplete ? "success" : "warning"}>{calibrationLabels[calibration.status]}</ReadinessStatus></p>
          {calibration.lastFailure && <p>Your latest calibration checks failed. You can retry.</p>}
          <Link href="/app/builder/calibration" className="secondary-button">{calibrationLink}</Link>
        </li>
      </ul>
    </section>
  </div>;
}
