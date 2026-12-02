import "server-only";

import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireAuthentication } from "@/server/auth";
import { createAdminService } from "./service";

export const adminService = createAdminService(prisma, getCurrentUser);

export async function requireAdminPage(returnTo: string) {
  const user = await requireAuthentication({ kind: "page", returnTo });
  if (!user.roles.includes("ADMIN")) notFound();
  return user;
}
