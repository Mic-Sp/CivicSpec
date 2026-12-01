import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteFrame } from "@/components/SiteFrame";
import { readPublicProject } from "@/server/catalog/request";
import { ProjectBrief } from "@/components/catalog/ProjectBrief";

export const dynamic = "force-dynamic";
// Metadata never queries a private title or varies between absent/draft records.
export const metadata: Metadata = { title: "Anonymous project brief | CivicSpec", description: "A bounded, anonymous community project brief." };
export default async function PublicProjectPage({ params }: { params: Promise<{ opaqueSlug: string }> }) {
  const project = await readPublicProject((await params).opaqueSlug);
  if (!project) notFound();
  return <SiteFrame><article className="public-project">
    <Link className="secondary-button" href="/projects" prefetch={false}>Back to projects</Link>
    <ProjectBrief project={project} />
    <section className="catalog-callout" aria-labelledby="builder-next"><h2 id="builder-next">Build something useful</h2><p>Create an account and choose Builder during onboarding, or sign in to your workspace. The Builder workspace shows your readiness and available opportunities.</p>
      <div className="landing-actions"><Link className="primary-button" href="/auth?mode=register&returnTo=%2Fapp">Join as a Builder</Link><Link className="secondary-button" href="/auth?returnTo=%2Fapp">Sign in to your workspace</Link></div>
    </section>
  </article></SiteFrame>;
}
