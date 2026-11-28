import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, Clock3 } from "lucide-react";
import { OwnerStatusBadge } from "@/components/owner/OwnerStatusBadge";
import { ReviewForm } from "@/components/review/ReviewForm";
import { ownerCategories } from "@/lib/owner-intake";
import { requireReviewPage, reviewService } from "@/server/review/request";
import { reviewAction } from "./actions";

export const metadata: Metadata = { title: "Specification queue | CivicSpec", robots: { index: false, follow: false } };

function QueueAge({ since, asOf }: { since: Date; asOf: number }) {
  const days = Math.max(0, Math.floor((asOf - since.getTime()) / 86400000));
  return <p className="planned-badge"><Clock3 size={18} aria-hidden="true" />
    <time dateTime={since.toISOString()}>Waiting {days === 0 ? "less than a day" : `${days} ${days === 1 ? "day" : "days"}`}</time>
  </p>;
}

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<{ page?: string; request?: string }> }) {
  const user = await requireReviewPage("/app/review");
  const params = await searchParams;
  const result = await reviewService.queue(Number(params.page ?? 1), params.request);
  return <div className="owner-view review-queue">
    <h1>Specification queue</h1>
    {params.request && <Link className="secondary-button" href="/app/review">View full queue</Link>}
    <section className="workspace-panel" aria-labelledby="requests">
      <h2 id="requests">Incoming and active reviews</h2>
      {result.requests.length ? <ul className="review-entries">{result.requests.map(item => <li key={item.id}>
        <h3>{item.title}</h3>
        <div className="review-labels"><OwnerStatusBadge status={item.state} />
          <OwnerStatusBadge status={item.assigned ? "ASSIGNED_FOR_REVIEW" : "UNASSIGNED"} />
        </div>
        <QueueAge since={item.queuedAt} asOf={result.asOf} />
        <p>Complexity {item.complexity?.toLowerCase() ?? "not yet assessed"}</p>
        {item.flag && <p className="planned-badge"><AlertCircle size={18} aria-hidden="true" />{item.flag}</p>}
        {item.canOpen ? <Link className="primary-button" href={`/app/review/${encodeURIComponent(item.id)}`}>Open review</Link>
          : !item.assigned ? <ReviewForm action={reviewAction.bind(null, "claim", item.id, user.id)} label="Claim review" />
            : <p>Assigned to another reviewer.</p>}
      </li>)}</ul> : <p>There are no submitted requests or escalations on this page.</p>}
    </section>
    <section className="workspace-panel" aria-labelledby="verifications">
      <h2 id="verifications">Owner eligibility verifications</h2>
      {result.verifications.length ? <ul className="review-entries">{result.verifications.map(item => <li key={item.id}>
        <h3>{item.legalName}</h3>
        <div className="review-labels"><p>{ownerCategories[item.category]}</p><OwnerStatusBadge status={item.eligibilityStatus} /></div>
        <QueueAge since={item.updatedAt} asOf={result.asOf} />
        <Link className="secondary-button" href={`/app/review/eligibility/${encodeURIComponent(item.id)}`}>Review attestation</Link>
      </li>)}</ul> : <p>There are no attestations awaiting review on this page.</p>}
    </section>
    <nav aria-label="Queue pages" className="owner-actions">
      {result.page > 1 && <Link className="secondary-button" href={`/app/review?page=${result.page - 1}`}>Previous page</Link>}
      {result.more && <Link className="secondary-button" href={`/app/review?page=${result.page + 1}`}>Next page</Link>}
    </nav>
  </div>;
}
