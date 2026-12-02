import type { Metadata } from "next";
import Link from "next/link";
import { GovernanceForm } from "@/components/admin/GovernanceForm";
import { GovernanceDate, GovernancePagination, governanceHref } from "@/components/admin/GovernanceNavigation";
import { adminAuditPath, adminReportsPath, safetyCategories, safetyStatuses } from "@/lib/governance";
import { readReports } from "@/server/admin/audit";
import { adminPage, reportStatus, type AdminParams } from "@/server/admin/policy";
import { adminService, requireAdminPage } from "@/server/admin/request";
import { governanceAction } from "../actions";

export const metadata: Metadata = { title: "Safety reports | CivicSpec" };

export default async function AdminReportsPage({ searchParams }: { searchParams: Promise<AdminParams> }) {
  const actor = await requireAdminPage(adminReportsPath);
  const params = await searchParams;
  const status = params.status === undefined || params.status === "" ? "" : reportStatus.safeParse(params.status).data;
  const page = adminPage(params.page);
  const result = status === undefined ? null : await readReports(adminService, page, status);
  return <div className="governance-view">
    <header><h1>Safety reports</h1><p className="workspace-introduction">Review private participant reports and record their disposition.</p>
      <Link className="secondary-button" href={adminAuditPath}>Back to audit and governance</Link></header>
    <form action={adminReportsPath} className="workspace-panel governance-form" aria-label="Filter safety reports">
      <label className="form-field">Report status<select name="status" defaultValue={status ?? ""}>
        <option value="">All report statuses</option>
        {Object.entries(safetyStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button className="primary-button">Filter reports</button>
    </form>
    <section className="workspace-panel governance-view" aria-labelledby="reports">
      <h2 id="reports">Submitted reports</h2>
      {result ? result.reports.length ? <ul className="governance-list">{result.reports.map(report => <li key={report.id}>
        <h3>{safetyCategories[report.category]} · {safetyStatuses[report.status]}</h3>
        <p className="field-help">Report ID {report.id} · <GovernanceDate date={report.createdAt} /></p>
        <p className="verbatim">{report.details}</p>
        <GovernanceForm action={governanceAction.bind(null, "report", actor.id, report.id, undefined)} label="Save report status" secondary>
          <label className="form-field">Disposition<select name="status" defaultValue={report.status}>
            {Object.entries(safetyStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </GovernanceForm>
      </li>)}</ul> : <p>No safety reports match this filter.</p> : <p role="alert" className="form-errors">Choose a valid report status.</p>}
      {result && <GovernancePagination page={page} hasNext={result.hasNext}
        href={next => governanceHref(adminReportsPath, { status: status ?? "" }, next)} />}
    </section>
  </div>;
}
