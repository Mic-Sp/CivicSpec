"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import type { RoleType } from "@prisma/client";
import type { WorkspaceAlerts } from "@/lib/workspace-alerts";

export function useLiveAlerts(initial: WorkspaceAlerts | null, accountId: string, role: RoleType) {
  const [live, setLive] = useState<{ base: WorkspaceAlerts | null; role: RoleType; alerts: WorkspaceAlerts | null; failed: boolean } | null>(null);
  const { alerts, failed } = live?.base === initial && live.role === role ? live : { alerts: initial?.role === role ? initial : null, failed: !initial };
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function refresh() {
      if (running || document.visibilityState === "hidden") return;
      running = true;
      try {
        const response = await fetch(`/api/workspace/alerts?account=${encodeURIComponent(accountId)}&role=${role}`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setLive({ base: initial, role, alerts: null, failed: true }); router.refresh(); return;
        }
        if (!response.ok) throw new Error("Unavailable");
        const current: WorkspaceAlerts = await response.json();
        if (current.role !== role) throw new Error("Workspace role changed");
        if (!controller.signal.aborted) setLive({ base: initial, role, alerts: current, failed: false });
      } catch { if (!controller.signal.aborted) setLive(previous => ({ base: initial, role, alerts: previous?.base === initial && previous.role === role ? previous.alerts : initial?.role === role ? initial : null, failed: true })); }
      finally { running = false; }
    }
    void refresh();
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [accountId, path, router, initial, role]);
  return { alerts, failed };
}

export function AlertBadge({ count }: { count: number | undefined }) {
  return <a className={`secondary-button${count ? " workspace-alert-badge" : ""}`} href="#workspace-alerts"><Bell size={20} aria-hidden="true" />Actions {count === undefined ? "unavailable" : `(${count})`}</a>;
}

function AlertList({ items }: { items: WorkspaceAlerts["items"] }) {
  return <ul className="action-alert-list">{items.map(item => <li key={item.id}>
    <h3>{item.title}</h3><p>{item.preview}</p><Link className="secondary-button" href={item.href}>{item.action}</Link>
  </li>)}</ul>;
}

export function ActionableAlerts({ alerts, failed }: { alerts: WorkspaceAlerts | null; failed: boolean }) {
  return <section className="workspace-alerts workspace-panel" id="workspace-alerts" data-pending={!!alerts?.total} tabIndex={-1} aria-labelledby="workspace-alerts-heading">
    <h2 id="workspace-alerts-heading" tabIndex={-1}><Bell size={22} aria-hidden="true" />Actions needing attention</h2>
    <p role="status">{failed ? "Alerts couldn’t be refreshed. Check your submissions or review queue; we’ll retry automatically." : alerts?.total ? `${alerts.total} pending ${alerts.total === 1 ? "action" : "actions"}.` : "You have no pending actions."}</p>
    {!!alerts?.items.length && <AlertList items={alerts.items.slice(0, 3)} />}
    {alerts && alerts.items.length > 3 && <details><summary>Show {alerts.items.length - 3} more actions</summary><AlertList items={alerts.items.slice(3)} /></details>}
    {alerts && alerts.total > alerts.items.length && <p>Showing {alerts.items.length} actions. All pending items remain available in your submissions, eligibility records, and review queue.</p>}
  </section>;
}
