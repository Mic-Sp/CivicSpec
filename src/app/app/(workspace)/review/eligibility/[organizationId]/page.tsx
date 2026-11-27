import type { Metadata } from "next";
import Link from "next/link";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { ReviewForm } from "@/components/review/ReviewForm";
import { ownerCategories } from "@/lib/owner-intake";
import { requireReviewPage, reviewService, unavailableReviewPage } from "@/server/review/request";
import { mayVerifyEligibility } from "@/server/review/validation";
import { reviewAction } from "../../actions";

export const metadata: Metadata = { title: "Eligibility review | CivicSpec", robots: { index: false, follow: false } };

export default async function EligibilityReview({ params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  const user = await requireReviewPage(`/app/review/eligibility/${encodeURIComponent(organizationId)}`);
  const entry = await reviewService.readEligibility(organizationId).catch(unavailableReviewPage);
  const noncommercial = mayVerifyEligibility(entry.category, entry.noncommercialAttest);
  return <div className="owner-view">
    <h1>Eligibility review</h1>
    <section className="workspace-panel" aria-labelledby="attestation">
      <h2 id="attestation">{entry.legalName}</h2>
      <OwnerStatusBadge status={entry.eligibilityStatus} />
      <dl className="account-details">
        <div><dt>Owner category</dt><dd>{ownerCategories[entry.category]}</dd></div>
        <div><dt>Noncommercial purpose attested</dt><dd>{entry.noncommercialAttest ? "Yes" : "No"}</dd></div>
        <div><dt>Public registration reference</dt><dd>{entry.einOrRegistration ?? "None provided"}</dd></div>
        <div><dt>Website</dt><dd>{entry.websiteUrl ?? "None provided"}</dd></div>
      </dl>
      <p>{noncommercial ? "Verify the reported eligibility using the information available. Indicate Needs information if you cannot verify it." : "Commercial or unattested purposes must be deferred for this pilot."}</p>
      {entry.reviewNotes && <p className="verbatim">Previous reviewer notes: {entry.reviewNotes}</p>}
      <ReviewForm action={reviewAction.bind(null, "eligibility", organizationId, user.id)} label="Record eligibility decision">
        <input type="hidden" name="revision" value={entry.updatedAt.toISOString()} />
        <div className="form-field"><label htmlFor="decision">Eligibility decision</label>
          <select id="decision" name="decision" required defaultValue={noncommercial ? "" : "DEFERRED"}>
            {noncommercial ? <><option value="">Choose a decision</option><option value="VERIFIED">Verified</option>
              <option value="NEEDS_INFO">Needs information</option><option value="REJECTED">Rejected</option></>
              : <option value="DEFERRED">Deferred</option>}
          </select>
        </div>
        <div className="form-field"><label htmlFor="review-notes">Reviewer notes</label>
          <textarea id="review-notes" name="notes" rows={4} required maxLength={1500} aria-describedby="notes-help" />
          <p className="field-help" id="notes-help">Record the basis for your decision. These notes are internal. Do not include credentials or personal records.</p>
        </div>
      </ReviewForm>
    </section>
    <Link className="secondary-button" href="/app/review">Back to specification queue</Link>
  </div>;
}
