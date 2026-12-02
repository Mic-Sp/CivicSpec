import type { Metadata } from "next";
import Link from "next/link";
import { GovernanceDate, GovernancePagination, governanceHref } from "@/components/admin/GovernanceNavigation";
import { adminUsersPath } from "@/lib/governance";
import { roleNames } from "@/lib/workspace";
import { accountSearch, adminPage, type AdminParams } from "@/server/admin/policy";
import { adminService, requireAdminPage } from "@/server/admin/request";

export const metadata: Metadata = { title: "People and roles | CivicSpec" };

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<AdminParams> }) {
  await requireAdminPage(adminUsersPath);
  const params = await searchParams;
  const search = accountSearch.safeParse(params.q ?? "");
  const page = adminPage(params.page);
  const result = search.success ? await adminService.listUsers(search.data, page) : null;
  return <div className="governance-view">
    <header><h1>People and roles</h1><p className="workspace-introduction">Inspect accounts and manage platform access and confidential eligibility.</p></header>
    <form className="workspace-panel governance-form" action={adminUsersPath} aria-label="Find registered accounts">
      <label className="form-field">Name, email, or account ID<input name="q" defaultValue={search.data ?? ""} maxLength={100} /></label>
      <div className="governance-actions"><button className="primary-button">Search accounts</button>
        <Link href={adminUsersPath} className="secondary-button">Clear search</Link></div>
      {!search.success && <p role="alert" className="form-errors">Enter one short account search.</p>}
    </form>
    {result && <section className="workspace-panel governance-view" aria-labelledby="accounts">
      <h2 id="accounts">Registered accounts</h2>
      {result.users.length ? <ul className="governance-list">{result.users.map(user => <li key={user.id}>
        <h3><Link className="governance-link" href={`${adminUsersPath}/${user.id}`} prefetch={false}>{user.displayName}</Link></h3>
        <p>{user.email}</p>
        <p>{user.isSuspended ? "Suspended" : "Active account"} · {user.roles.map(({ role }) => roleNames[role]).join(", ") || "No assigned roles"}</p>
        <p className="field-help">Registered <GovernanceDate date={user.createdAt} /></p>
      </li>)}</ul> : <p>No accounts match this search.</p>}
      <GovernancePagination page={page} hasNext={result.hasNext} href={next => governanceHref(adminUsersPath, { q: search.data ?? "" }, next)} />
    </section>}
  </div>;
}
