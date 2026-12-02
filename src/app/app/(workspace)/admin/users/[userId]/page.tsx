import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { GovernanceForm } from "@/components/admin/GovernanceForm";
import { GovernanceDate } from "@/components/admin/GovernanceNavigation";
import { adminUsersPath, verificationLabels } from "@/lib/governance";
import { roleNames, workspaceRoles } from "@/lib/workspace";
import { adminService, requireAdminPage } from "@/server/admin/request";
import { governanceAction } from "../../actions";

export const metadata: Metadata = { title: "Account governance | CivicSpec" };
type Referral = NonNullable<Awaited<ReturnType<typeof adminService.getUser>>>["partnerReferrals"][number];

function VerificationStatus({ current = "PENDING" }: { current?: keyof typeof verificationLabels }) {
  return <label className="form-field">Verification status<select name="status" defaultValue={current}>
    {Object.entries(verificationLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
  </select></label>;
}

function ReferralForm({ actorId, userId, row }: { actorId: string; userId: string; row?: Referral }) {
  return <GovernanceForm action={governanceAction.bind(null, "referral", actorId, userId, row?.id)}
    label={row ? "Save referral" : "Add referral"}>
    <input type="hidden" name="revision" value={row ? String(row.updatedAt.getTime()) : "new"} />
    <label className="form-field">Partner organization<input name="partner" required maxLength={100} defaultValue={row?.partnerOrgName} /></label>
    <label className="form-field">Cohort (optional)<input name="cohort" maxLength={100} defaultValue={row?.cohortLabel ?? ""} /></label>
    <label className="terms-choice"><input type="checkbox" name="consent" defaultChecked={row?.consentRecorded} />
      <span>The builder consented to record this referral.</span>
    </label>
    <VerificationStatus current={row?.status} />
  </GovernanceForm>;
}

export default async function AccountGovernancePage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const actor = await requireAdminPage(adminUsersPath);
  const user = await adminService.getUser(userId);
  if (!user) notFound();
  const priority = user.priorityEligibility;
  return <div className="governance-view">
    <header>
      <Link className="secondary-button" href={adminUsersPath}>Back to people and roles</Link>
      <h1>{user.displayName}</h1>
      <p>{user.email} · {user.isSuspended ? "Suspended" : "Active account"}</p>
      <p className="field-help">Account ID {user.id} · Registered <GovernanceDate date={user.createdAt} /></p>
    </header>
    <section className="workspace-panel governance-view" aria-labelledby="platform-roles">
      <h2 id="platform-roles">Platform roles</h2>
      <p>Removing the Builder role ends any active assignment and starts repository access cleanup.</p>
      <ul className="governance-list">{workspaceRoles.map(role => {
        const granted = user.roles.some(entry => entry.role === role);
        return <li key={role}><h3>{roleNames[role]}</h3><p>{granted ? "Assigned" : "Unassigned"}</p>
          {role === "ADMIN" && actor.id === userId ? <p className="field-help">Your own Administrator role is protected.</p>
            : <GovernanceForm action={governanceAction.bind(null, "role", actor.id, userId, undefined)}
                label={`${granted ? "Revoke" : "Grant"} ${roleNames[role]}`} secondary={granted}>
              <input type="hidden" name="role" value={role} /><input type="hidden" name="grant" value={String(!granted)} />
            </GovernanceForm>}
        </li>;
      })}</ul>
    </section>
    <section className="workspace-panel governance-view" aria-labelledby="confidential-eligibility">
      <h2 className="governance-icon-heading" id="confidential-eligibility"><LockKeyhole size={22} aria-hidden="true" />Confidential eligibility</h2>
      <p>Record only the eligibility decision and consented referral information needed for routing. Leave out personal history and evidence documents.</p>
      <div className="governance-item">
        <h3>Priority eligibility</h3>
        <p>{priority ? verificationLabels[priority.status] : "No record"}</p>
        {priority?.verifiedAt && <p>Verified <GovernanceDate date={priority.verifiedAt} /></p>}
        {priority?.revokedAt && <p>Revoked <GovernanceDate date={priority.revokedAt} /></p>}
        <GovernanceForm action={governanceAction.bind(null, "priority", actor.id, userId, priority ? String(priority.updatedAt.getTime()) : "new")}
          label="Save priority eligibility">
          <VerificationStatus current={priority?.status} />
        </GovernanceForm>
      </div>
      <div className="governance-item">
        <h3>Partner referrals</h3>
        <p>A verified referral with recorded consent can satisfy the sandbox readiness requirement.</p>
        {user.partnerReferrals.length ? <ul className="governance-list">{user.partnerReferrals.map(row => <li key={row.id}>
          <details><summary>{row.partnerOrgName}{row.cohortLabel ? ` · ${row.cohortLabel}` : ""} · {verificationLabels[row.status]}</summary>
            {row.verifiedAt && <p>Verified <GovernanceDate date={row.verifiedAt} /></p>}
            <ReferralForm actorId={actor.id} userId={userId} row={row} />
          </details>
        </li>)}</ul> : <p>No partner referrals.</p>}
        <details><summary>Add a partner referral</summary><ReferralForm actorId={actor.id} userId={userId} /></details>
      </div>
    </section>
  </div>;
}
