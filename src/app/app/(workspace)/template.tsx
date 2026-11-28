import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import { getWorkspaceAlerts, requireWorkspace } from "@/server/workspace/request";

export default async function WorkspaceTemplate({ children }: { children: React.ReactNode }) {
  const workspace = await requireWorkspace("/app");
  const alerts = await getWorkspaceAlerts(workspace.activeRole).catch(() => null);
  return <WorkspaceShell key={`${workspace.user.id}:${workspace.user.roles.join(",")}`} user={workspace.user} initialAlerts={alerts} initialRole={workspace.activeRole}>{children}</WorkspaceShell>;
}
