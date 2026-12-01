import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteFrame } from "@/components/SiteFrame";
import { portfolio } from "@/server/acceptance/portfolio-request";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verify contribution | CivicSpec", robots: { index: false, follow: false } };

export default async function VerifyContributionPage({ params }: { params: Promise<{ token: string }> }) {
  const result = await portfolio.verify((await params).token);
  if (!result) notFound();
  const { contribution } = result;
  return <SiteFrame><article className="public-project">
    <h1>{contribution.neutralTitle}</h1>
    <p>{result.publicName}</p>
    <p>{contribution.neutralSummary}</p>
    <p>Completed <time dateTime={contribution.completedAt.toISOString()}>{contribution.completedAt.toISOString().slice(0, 10)} UTC</time></p>
    {result.showMilestones && <p>Technical review passed and stakeholder acceptance recorded.</p>}
    {result.showSkills && contribution.verifiedSkills.length > 0 && <ul className="catalog-skills">{contribution.verifiedSkills.map(skill => <li key={skill}>{skill}</li>)}</ul>}
  </article></SiteFrame>;
}
