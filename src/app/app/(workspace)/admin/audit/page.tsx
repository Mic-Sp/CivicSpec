import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { GovernanceForm } from "@/components/admin/GovernanceForm";
import { GovernanceDate, GovernancePagination, governanceHref } from "@/components/admin/GovernanceNavigation";
import { env } from "@/lib/env";
import { adminAuditPath, adminReportsPath, safetyStatuses, verificationLabels } from "@/lib/governance";
import { roleNames } from "@/lib/workspace";
import { readAudit, readOversight } from "@/server/admin/audit";
import type { AdminParams } from "@/server/admin/policy";
import { adminService, requireAdminPage } from "@/server/admin/request";
import { governanceAction } from "../actions";

export const metadata: Metadata = { title: "Audit and repository governance | CivicSpec" };

function statusLabel(value: string | null) {
  if (!value) return "No prior record";
  const labels: Record<string, string> = { ...verificationLabels, ...safetyStatuses };
  return labels[value] ?? value;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<AdminParams> }) {
  const actor = await requireAdminPage(adminAuditPath);
  const [audit, overview] = await Promise.all([readAudit(adminService, await searchParams), readOversight(adminService)]);
  const values = audit.values;
  const summary = [
    ["Submitted requests", overview.submissions],
    ["Published projects", overview.published],
    ["Completed projects", overview.completed],
    ["Unresolved safety reports", overview.openReports],
  ] as const;
  return <div className="governance-view">
    <header><h1>Audit and repository governance</h1><p className="workspace-introduction">Review consequential events, pilot outcomes, and GitHub access cleanup.</p></header>
    <section className="workspace-panel governance-view" aria-labelledby="pilot-operations">
      <h2 id="pilot-operations">Pilot operations</h2>
      <dl className="governance-facts">{summary.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <div className="governance-actions">
        <Link className="secondary-button" href={adminReportsPath}>Review safety reports</Link>
        <Link className="secondary-button" href="/app/review">Review eligibility and project routing</Link>
      </div>
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="repository-governance">
      <h2 className="governance-icon-heading" id="repository-governance"><ShieldCheck size={22} aria-hidden="true" />Repository governance</h2>
      <p>Active mode <strong><code>{env.GITHUB_GOVERNANCE_MODE}</code></strong></p>
      {env.GITHUB_GOVERNANCE_MODE === "FREE_FORK_CI"
        ? <p>Builders work in private forks with read-only upstream access. Gitleaks and CI must pass on the exact pull request revision.</p>
        : <p>Pilot publication requires the configured mode to be FREE_FORK_CI.</p>}
      <div className="governance-item">
        <h3>Repository templates</h3>
        {overview.templates.length ? <ul className="governance-list">{overview.templates.map(template => <li key={template.slug}>
          <strong>{template.displayName}</strong>
          <p>{template.language} · {template.framework} · Version {template.templateVersion} · {template.isActive ? "Active" : "Inactive"}</p>
          <p className="field-help">Gitleaks workflow {template.hasGitleaksWorkflow ? "included" : "missing"} · CI test workflow {template.hasCiTestWorkflow ? "included" : "missing"}</p>
        </li>)}</ul> : <p>No repository templates are registered.</p>}
      </div>
      <div className="governance-item">
        <h3 id="repository-cleanup">Repository access cleanup</h3>
        {overview.alerts.length ? <>
          <p className="governance-feedback catalog-notice"><AlertTriangle size={20} aria-hidden="true" />{overview.cleanupCount} repository grants require cleanup. Reassignment stays blocked until revocation is confirmed.</p>
          {overview.cleanupCount > overview.alerts.length && <p>Showing the first {overview.alerts.length} grants.</p>}
          <ul className="governance-list">{overview.alerts.map(({ id, assignmentId, status, repository: { project } }) => <li key={id}>
            <strong>{project.opaqueSlug} · {status === "FAILED_RECONCILIATION" ? "Revocation failed" : "Revocation pending"}</strong>
            <p className="field-help">Grant ID {id}</p>
            <Link className="governance-link" href={governanceHref(adminAuditPath, { entity: project.opaqueSlug }) + "#audit-events"}>View {project.opaqueSlug} events</Link>
            {assignmentId ? <GovernanceForm action={governanceAction.bind(null, "cleanup", actor.id, assignmentId, undefined)}
              label="Retry repository cleanup" secondary /> : <p>Inspect access in GitHub using the grant ID and the project’s repository record.</p>}
          </li>)}</ul>
        </> : <p>No pending or failed revocations.</p>}
      </div>
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="withdrawal-review">
      <h2 id="withdrawal-review">Withdrawal patterns for review</h2>
      <p>Accounts appear after three voluntary withdrawals in 30 days. This flag is for human review and carries no automatic penalty.</p>
      {overview.flags.length ? <ul className="governance-list">{overview.flags.map(flag => <li key={flag.actorId}>
        <Link className="governance-link" href={governanceHref(adminAuditPath, { action: "PROJECT_CLAIM_RELEASED", actor: flag.actorId }) + "#audit-events"}>
          {flag.count} withdrawals · Account {flag.actorId}
        </Link>
      </li>)}</ul> : <p>No withdrawal patterns need review.</p>}
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="audit-events">
      <h2 id="audit-events">Audit events</h2>
      <p>Events are append-only. Date filters include both selected calendar days in UTC.</p>
      <form className="governance-form" action={adminAuditPath + "#audit-events"} aria-label="Filter audit events">
        <div className="governance-facts">
          <label className="form-field">Event type<select name="action" defaultValue={values?.action ?? ""}>
            <option value="">All event types</option>
            {values?.action && !audit.actions.includes(values.action) && <option value={values.action}>{values.action}</option>}
            {audit.actions.map(action => <option value={action} key={action}>{action}</option>)}
          </select></label>
          <label className="form-field">Actor ID or email<input name="actor" defaultValue={values?.actor ?? ""} maxLength={254} /></label>
          <label className="form-field">Entity ID or project code<input name="entity" defaultValue={values?.entity ?? ""} maxLength={128} /></label>
          <div className="governance-facts">
            <label className="form-field">From date<input type="date" name="from" defaultValue={values?.from ?? ""} /></label>
            <label className="form-field">Through date<input type="date" name="to" defaultValue={values?.to ?? ""} /></label>
          </div>
        </div>
        <div className="governance-actions"><button className="primary-button">Apply audit filters</button>
          <Link className="secondary-button" href={adminAuditPath + "#audit-events"}>Clear filters</Link>
        </div>
      </form>
      {audit.error ? <p role="alert" className="form-errors">{audit.error}</p> : audit.events.length ? <ol className="governance-list">
        {audit.events.map(event => <li key={event.id}>
          <h3><code>{event.action}</code></h3>
          <dl className="governance-facts">
            <div><dt>Recorded</dt><dd><GovernanceDate date={event.createdAt} /></dd></div>
            <div><dt>Actor</dt><dd>{event.actorId ? <>{event.actorName && <>{event.actorName}<br /></>}{event.actorId}</> : "System"}</dd></div>
            <div><dt>Entity</dt><dd>{event.entityType} · {event.entityId}</dd></div>
          </dl>
          {event.rationale && <p>{event.rationale}</p>}
          {event.role && <p>Role {roleNames[event.role]}</p>}
          {event.status && <p>Decision changed from {statusLabel(event.previousStatus)} to {statusLabel(event.status)}.</p>}
        </li>)}
      </ol> : <p>No events match these filters.</p>}
      {values && <GovernancePagination page={audit.page} hasNext={audit.hasNext}
        href={page => governanceHref(adminAuditPath, values, page) + "#audit-events"} />}
    </section>
  </div>;
}
