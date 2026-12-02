"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { adminAuditPath, adminReportsPath, adminUsersPath } from "@/lib/governance";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { entityId, GovernanceError, requireAdminActor } from "@/server/admin/policy";
import { adminService } from "@/server/admin/request";
import { builderDelivery } from "@/server/github/delivery-request";

type AdminOperation = "role" | "priority" | "referral" | "cleanup" | "report";
export type GovernanceFormState = { status: "idle" | "success" | "error"; message: string };

function value(data: FormData, key: string) {
  const values = data.getAll(key);
  return values.length === 1 && typeof values[0] === "string" ? values[0] : undefined;
}

export async function governanceAction(operation: AdminOperation, actorId: string, target: string, relatedId: string | undefined,
  _previous: GovernanceFormState, data: FormData): Promise<GovernanceFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const actor = requireAdminActor(await getCurrentUser());
    if (actor.id !== actorId || !entityId.safeParse(target).success) throw new AuthError(403);
    if (!await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("admin-governance", actor.id)) {
      throw new GovernanceError("Too many updates. Wait a few minutes before trying again.");
    }
    let message: string;
    switch (operation) {
      case "role": {
        const rawGrant = value(data, "grant");
        const result = await adminService.setRole(target, {
          role: value(data, "role"), grant: rawGrant === "true" ? true : rawGrant === "false" ? false : undefined,
        });
        const clean = await Promise.all(result.released.map(id => builderDelivery.reconcileRelease(id, "admin").catch(() => false)));
        message = clean.includes(false) ? "Role removed. Repository access cleanup is pending in the audit workspace."
          : result.changed ? "Role updated." : "This role was already up to date.";
        break;
      }
      case "priority":
        await adminService.setPriority(target, { revision: relatedId, status: value(data, "status") });
        message = "Priority eligibility saved.";
        break;
      case "referral": {
        const check = data.getAll("consent");
        await adminService.setReferral(target, {
          id: relatedId, revision: value(data, "revision"), status: value(data, "status"),
          partner: value(data, "partner"), cohort: value(data, "cohort"),
          consent: check.length === 0 ? false : value(data, "consent") === "on" ? true : undefined,
        });
        message = "Partner referral saved.";
        break;
      }
      case "cleanup": {
        const revoked = await builderDelivery.reconcileRelease(target, "admin");
        revalidatePath(adminAuditPath);
        if (!revoked) throw new GovernanceError("Repository access cleanup could not be verified. Reassignment remains blocked.");
        message = "Repository access cleanup verified.";
        break;
      }
      case "report":
        await adminService.setReportStatus(target, value(data, "status"));
        message = "Report status saved.";
        revalidatePath(adminReportsPath);
        break;
      default:
        throw new AuthError(403);
    }
    revalidatePath(adminUsersPath);
    if (["role", "priority", "referral"].includes(operation)) revalidatePath(`${adminUsersPath}/${target}`);
    revalidatePath(adminAuditPath);
    return { status: "success", message };
  } catch (error) {
    return { status: "error", message: error instanceof AuthError ? "Administrator access is required."
      : error instanceof GovernanceError ? error.message : "The update could not be saved. Try again." };
  }
}
