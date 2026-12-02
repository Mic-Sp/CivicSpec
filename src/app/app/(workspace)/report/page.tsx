import type { Metadata } from "next";
import { GovernanceForm } from "@/components/admin/GovernanceForm";
import { safetyCategories, safetyReportPath } from "@/lib/governance";
import { requireWorkspace } from "@/server/workspace/request";
import { safetyReportAction } from "./actions";

export const metadata: Metadata = { title: "Report a safety concern | CivicSpec", robots: { index: false, follow: false } };

export default async function SafetyReportPage() {
  const { user } = await requireWorkspace(safetyReportPath);
  return <div className="governance-view">
    <header><h1>Report a safety concern</h1>
      <p className="workspace-introduction">Tell administrators about unsafe work, exploitation, or misconduct. Your report is private.</p></header>
    <section className="workspace-panel" aria-label="Safety report">
      <GovernanceForm action={safetyReportAction.bind(null, user.id)} label="Submit private report">
        <label className="form-field">Category<select name="category" defaultValue="" required>
          <option value="" disabled>Choose a category</option>
          {Object.entries(safetyCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="form-field">What happened?<textarea name="details" rows={6} required maxLength={2000} aria-describedby="report-help" /></label>
        <p className="field-help" id="report-help">Include enough detail to help us understand the concern. Leave out passwords and access tokens.</p>
      </GovernanceForm>
    </section>
  </div>;
}
