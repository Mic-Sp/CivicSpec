import type { Metadata } from "next";
import { adminUsersPath } from "@/lib/governance";
import { requireAdminPage } from "@/server/admin/request";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdminPage(adminUsersPath);
  return children;
}
