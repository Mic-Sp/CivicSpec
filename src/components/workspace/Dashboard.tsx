"use client";

import Link from "next/link";
import { CheckCircle2, Clock3, ListChecks } from "lucide-react";
import { useWorkspace } from "./WorkspaceShell";
import { adminAuditPath } from "@/lib/governance";
import { roleNames, workspaceContent } from "@/lib/workspace";

const workspaceNextLinks = {
  PROBLEM_OWNER: { href: "/app/owner/eligibility", label: "Review owner eligibility" },
  DEVELOPER: { href: "/app/builder", label: "Review builder readiness" },
  REVIEWER: { href: "/app/account", label: "Review account settings" },
  ADMIN: { href: adminAuditPath, label: "Review audit and governance" },
} as const;

export function Dashboard() {
  const { user, activeRole, alerts } = useWorkspace();
  const nextAction = alerts?.items[0];
  const content = workspaceContent[activeRole];
  const nextLink = workspaceNextLinks[activeRole];
  return (
    <div className="dashboard">
      <p className="eyebrow">Hello, {user.displayName}.</p>
      <h1>{content.title}</h1>
      <p className="workspace-introduction">{content.introduction}</p>
      <p className="authorized-access">Your access: {user.roles.map(role => roleNames[role]).sort().join(", ")}.</p>
      <section className="workspace-panel next-action" aria-labelledby="next-action-heading">
        <div className="panel-title"><ListChecks size={24} aria-hidden="true" /><h2 id="next-action-heading">Your next step</h2></div>
        <p>{nextAction?.title ?? content.next}</p>
        {nextAction && <p>{nextAction.preview}</p>}
        <Link className="primary-button" href={nextAction?.href ?? nextLink.href}>{nextAction?.action ?? nextLink.label}</Link>
      </section>
      <section className="dashboard-status" aria-labelledby="status-heading">
        <h2 id="status-heading">Workspace status</h2>
        <p className="status-badge"><CheckCircle2 size={20} aria-hidden="true" /><span>Account active</span></p>
        <div className="status-card-grid">
          {content.sections.map(section => <article key={section.name} className="workspace-panel status-card">
            <h3>{section.name}</h3>{section.href ? <p className="planned-badge"><CheckCircle2 size={18} aria-hidden="true" /><span>Available</span></p> : <p className="planned-badge"><Clock3 size={18} aria-hidden="true" /><span>Coming soon</span></p>}<p>{section.description}</p>{section.href && <Link className="secondary-button" href={section.href}>Open {section.name.toLowerCase()}</Link>}
          </article>)}
        </div>
      </section>
    </div>
  );
}
