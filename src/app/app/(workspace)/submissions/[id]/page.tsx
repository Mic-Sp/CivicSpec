import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleHelp } from "lucide-react";
import { notFound } from "next/navigation";
import { DiscoveryUpdate } from "@/components/discovery/DiscoveryUpdate";
import { ChildProjects, SavedTime } from "@/components/owner/SubmissionSummary";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { prisma } from "@/lib/prisma";
import { capturedSections, sectionKeys, sections } from "@/lib/project-profile";
import { ownerCanEditDiscovery } from "@/lib/intake-review";
import { getCurrentUser } from "@/server/auth";
import { requireOwnerPage, getOwnerSubmission } from "@/server/discovery/owner-request";
import { SubmissionUnavailableError } from "@/server/discovery/owner-service";
import { createProfileService } from "@/server/discovery/project-profile";
import { updateDiscovery } from "./profile/actions";

export const metadata: Metadata = { title: "Request overview | CivicSpec", robots: { index: false, follow: false } };
export default async function SubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/app/submissions/${encodeURIComponent(id)}`;
  await requireOwnerPage(path);
  const [submission, view] = await Promise.all([
    getOwnerSubmission(id),
    createProfileService(prisma, getCurrentUser).read(id).catch((error: unknown) => {
      if (error instanceof SubmissionUnavailableError) notFound();
      throw error;
    }),
  ]);
  const captured = capturedSections(view.profile);
  const ready = view.verified && view.capturedAnswers === 4;
  const action = updateDiscovery.bind(null, id, view.accountId);
  return <div className="owner-view">
    <p className="eyebrow">Request overview</p><h1>{submission.title}</h1>
    <OwnerStatusBadge status={view.state} /><p>Last saved <SavedTime date={submission.draftState?.lastSavedAt ?? submission.updatedAt} /></p>
    <div className="owner-actions">
      {view.consent && <Link className="secondary-button" href={`${path}/profile`}>Inspect living project profile</Link>}
      {view.editable && <Link className="secondary-button" href={`${path}/interview`}>Resume draft</Link>}
      {view.consent && <Link className="secondary-button" href={`${path}/interview#history-heading`}>View original transcript</Link>}
      <Link className="secondary-button" href="/app/submissions">Back to my submissions</Link>
    </div>
    {view.escalation && <p className="owner-notice">{view.escalation}</p>}
    {view.clarification && <section className="workspace-panel" aria-labelledby="reviewer-feedback">
      <h2 id="reviewer-feedback">Reviewer requested clarification</h2>
      <p className="verbatim">{view.clarification}</p>
      <p>Update your saved discovery answers, then submit the request again.</p>
    </section>}
    <section className="workspace-panel" aria-labelledby="readiness-heading">
      <h2 id="readiness-heading">Review readiness</h2>
      <ul className="owner-records">
        <li>Recording and sharing acknowledgment <OwnerStatusBadge status={view.consent ? "RECORDED" : "MISSING"} /></li>
        <li>Noncommercial eligibility <OwnerStatusBadge status={view.eligibility ?? "MISSING"} /></li>
        <li>Required discovery answers <strong>{view.capturedAnswers} of 4 captured</strong></li>
      </ul>
      <h3>Profile sections</h3>
      <ul className="profile-checks">
        {sectionKeys.map(key => {
          const found = captured.includes(key);
          const Icon = found ? CheckCircle2 : CircleHelp;
          return <li key={key}><Icon size={18} aria-hidden="true" />{sections[key]} · {found ? "Captured" : "Unresolved"}</li>;
        })}
      </ul>
      {ownerCanEditDiscovery(view.state) && <>
        {!ready && <p>Record the privacy acknowledgment, verify noncommercial eligibility, and complete the four discovery answers before submitting.</p>}
        {ready && <p>A person will review your request and its original answers. Submitting moves the request out of draft editing.</p>}
        <DiscoveryUpdate action={action} version={view.version} kind="submit" label="Submit for review" disabled={!ready} />
      </>}
      {view.state === "SUBMITTED" && <p>Your request is waiting for human review.</p>}
    </section>
    <section className="workspace-panel"><h2>Child micro-projects</h2><ChildProjects submission={submission} /></section>
  </div>;
}
