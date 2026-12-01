import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryForm } from "@/components/builder/DeliveryForm";
import { contributionsPath } from "@/lib/acceptance";
import { requireBuilderPage } from "@/server/builder/request";
import { portfolio } from "@/server/acceptance/portfolio-request";
import { changeContributionShare } from "./actions";

export const metadata: Metadata = { title: "Contributions | CivicSpec", robots: { index: false, follow: false } };

export default async function ContributionsPage() {
  const user = await requireBuilderPage(contributionsPath);
  const records = await portfolio.list();
  return <div className="builder-view">
    <header><h1>Contributions</h1><p className="workspace-introduction">Completion records for technically reviewed work accepted by the project owner.</p></header>
    {records.length ? records.map(record => <article className="workspace-panel" key={record.id}>
      <h2>{record.neutralTitle}</h2>
      <p>{record.neutralSummary}</p>
      <p>Completed <time dateTime={record.completedAt.toISOString()}>{record.completedAt.toISOString().slice(0, 10)} UTC</time></p>
      {record.synthetic ? <p>Synthetic exercise completion.</p> : <>
        {record.shareLink?.isActive ? <p><Link className="secondary-button" href={`/verify/${record.shareLink.opaqueToken}`} prefetch={false}>Open verification link</Link></p>
          : <p>Create an unlisted link to share this summary as “CivicSpec contributor”. Anyone with the link can view it.</p>}
        <DeliveryForm action={changeContributionShare.bind(null, user.id, record.id, !record.shareLink?.isActive)}
          label={record.shareLink?.isActive ? "Revoke verification link" : "Create verification link"} />
      </>}
    </article>) : <p>No completed contributions yet.</p>}
  </div>;
}
