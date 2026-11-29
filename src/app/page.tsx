import Link from "next/link";

import { SiteFrame } from "@/components/SiteFrame";
import { getCurrentUser } from "@/server/auth";
import { readCatalog } from "@/server/catalog/request";
import { ProjectCard } from "@/components/catalog/ProjectCard";

export default async function Home() {
  const user = await getCurrentUser();
  // The catalog read excludes all stakeholder/routing/repository relations.
  // A catalog outage should leave the mission and navigation usable.
  const opportunities = await readCatalog({}, 3).catch(() => null);
  return (
    <SiteFrame signedInDisplayName={user?.displayName} workspaceHref={user ? "/app" : undefined}>
        <section className="intro-panel" aria-labelledby="welcome-heading">
          <p className="eyebrow">Community needs. Shared possibility.</p>
          <h1 id="welcome-heading">Real needs. Real code. Real experience.</h1>
          <p className="intro-copy">
            A foundation for turning community technical needs into bounded,
            human-reviewed projects and meaningful experience for builders.
          </p>
          <p>For verified nonprofits, eligible community groups, and noncommercial individuals. Volunteer participation is free; no payment is required.</p>
          <p className="placeholder-note">Pilot: explore anonymous opportunities now. Builder claiming is coming in a later step.</p>
          <div className="landing-actions">{user ? <Link className="primary-button" href="/app">Continue to your workspace</Link> : <><Link className="primary-button" href="/auth?mode=register">Create an account</Link><Link className="secondary-button" href="/auth">Sign in</Link></>}</div>
          <div className="landing-actions"><Link className="secondary-button" href="/projects" prefetch={false}>Explore projects</Link><Link className="secondary-button" href="/auth?mode=register&returnTo=%2Fapp%2Fsubmissions%2Fnew">Submit a need</Link></div>
        </section>
        <section className="catalog-featured" aria-labelledby="featured-projects"><h2 id="featured-projects">Published opportunities</h2>
          {opportunities?.projects.length ? <div className="catalog-grid">{opportunities.projects.map(project => <ProjectCard key={project.slug} project={project} />)}</div> : <p>{opportunities ? "New opportunities will appear here as they become available." : "Opportunities could not load. Try browsing projects again shortly."}</p>}
        </section>
    </SiteFrame>
  );
}
