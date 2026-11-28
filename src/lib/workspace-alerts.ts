import type { RoleType } from "@prisma/client";

export type WorkspaceAlert = {
  id: string;
  role: RoleType;
  title: string;
  preview: string;
  href: string;
  action: string;
};
export type WorkspaceAlerts = { role: RoleType | null; items: WorkspaceAlert[]; total: number };

export function reviewAlertLabel(clarified: boolean, escalated: boolean) {
  return clarified ? "Owner clarification received" : escalated ? "Request needs human review" : "Submitted request awaiting review";
}
