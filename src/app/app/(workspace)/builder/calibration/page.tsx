import type { Metadata } from "next";
import Link from "next/link";
import { BuilderForm } from "@/components/builder/BuilderForm";
import { ReadinessStatus } from "@/components/builder/ReadinessStatus";
import { calibrationLabels } from "@/lib/builder";
import { builderService, localBuilderSandbox, requireBuilderPage } from "@/server/builder/request";

export const metadata: Metadata = { title: "Sandbox Calibration | CivicSpec" };

export default async function CalibrationPage() {
  const user = await requireBuilderPage("/app/builder/calibration");
  const { github, calibration } = await builderService.read();
  const passed = calibration.status === "PASSED";
  const bypassed = calibration.status === "BYPASSED";

  return <div className="builder-view">
    <header>
      <Link href="/app/builder" className="text-button">Back to Builder readiness</Link>
      <h1>Sandbox Calibration</h1>
      <p className="workspace-introduction">Practice a small engineering change with synthetic data. This exercise records readiness practice only.</p>
    </header>
    <section className="workspace-panel builder-summary" aria-labelledby="calibration-status-heading">
      <h2 id="calibration-status-heading">Calibration status</h2>
      <div role="status">
        <p><ReadinessStatus tone={passed || bypassed ? "success" : "warning"}>{calibrationLabels[calibration.status]}</ReadinessStatus></p>
        {passed && <p>{calibration.solutionDigest ? "The pickup rules passed the behavior and allowed-content checks." : "Your calibration prerequisite is complete."}</p>}
        {bypassed && <p>Your verified referral satisfies calibration. You can still complete the exercise for practice.</p>}
      </div>
      {passed && (calibration.solutionDigest || calibration.headSha) && <p>
        {calibration.solutionDigest ? "Solution fingerprint " : "Checked commit "}
        <code>{calibration.solutionDigest ?? calibration.headSha}</code>
      </p>}
    </section>
    {!passed && <section className="workspace-panel" aria-labelledby="calibration-exercise-heading">
      <h2 id="calibration-exercise-heading">Fix pickup slot availability</h2>
      <p>A community pantry’s pickup scheduler puts visitors on the waitlist even when one slot remains. Edit the JSON rules so visitors can book whenever a slot is open.</p>
      <h3>Acceptance criteria</h3>
      <ul className="builder-criteria">
        <li>Return <code>waitlist</code> when zero slots are open.</li>
        <li>Return <code>available</code> when exactly one slot is open and when several slots are open.</li>
        <li>Use only <code>minimumOpenSlots</code> (a whole number from 0 to 20), <code>availableStatus</code>, and <code>fullStatus</code>. Both status fields accept <code>available</code> or <code>waitlist</code>.</li>
      </ul>
      {calibration.lastFailure && <div className="builder-result" id="calibration-result">
        <ReadinessStatus tone="error">Latest checks failed</ReadinessStatus>
        <p>{calibration.lastFailure}</p>
      </div>}
      {!github.verified ? <p>Verify a GitHub handle in <Link className="text-button" href="/app/builder">Builder readiness</Link> to start.</p>
        : localBuilderSandbox ? <BuilderForm mode={calibration.attemptToken ? "submit" : "start"} userId={user.id}
          attemptToken={calibration.attemptToken ?? undefined} retry={Boolean(calibration.lastFailure)} />
          : <p>Submission through the training repository will be available when GitHub calibration opens.</p>}
    </section>}
  </div>;
}
