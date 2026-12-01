import type { Metadata } from "next";
import Link from "next/link";
import { reviewDeliveryPath, verificationQueuePath } from "@/lib/acceptance";
import { requireReviewPage } from "@/server/review/request";
import { deliveryAcceptance } from "@/server/acceptance/request";

export const metadata: Metadata = { title: "Implementation queue | CivicSpec", robots: { index: false, follow: false } };

export default async function VerificationQueue() {
  await requireReviewPage(verificationQueuePath);
  const projects = await deliveryAcceptance.reviewQueue();
  return <div className="builder-view">
    <header><h1>Implementation queue</h1><p className="workspace-introduction">Review submitted revisions against the approved project scope.</p></header>
    {projects.length ? <ul className="review-entries">{projects.map(project => <li className="workspace-panel" key={project.id}>
      <h2>{project.opaqueSlug} · {project.anonymousProfile?.anonymizedAt ? project.anonymousProfile.publicTitle : "Micro-project"}</h2>
      <Link className="secondary-button" href={reviewDeliveryPath(project.id)} prefetch={false}>Verify deliverable</Link>
    </li>)}</ul> : <p>No deliverables are awaiting your technical review.</p>}
  </div>;
}
