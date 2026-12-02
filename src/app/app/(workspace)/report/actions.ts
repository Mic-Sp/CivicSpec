"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { adminAuditPath, adminReportsPath } from "@/lib/governance";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { GovernanceError } from "@/server/admin/policy";
import { submitSafetyReport } from "@/server/admin/report";
import type { GovernanceFormState } from "../admin/actions";

export async function safetyReportAction(expectedUserId: string, _previous: GovernanceFormState, data: FormData): Promise<GovernanceFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser();
    if (!user || user.id !== expectedUserId || !user.roles.length) return { status: "error", message: "Sign in to submit a safety report." };
    if (!await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("safety-report", user.id)) {
      throw new GovernanceError("Too many reports. Wait a few minutes before trying again.");
    }
    if (data.getAll("category").length !== 1 || data.getAll("details").length !== 1) throw new GovernanceError("Check the report form and try again.");
    await submitSafetyReport(prisma, user, { category: data.get("category"), details: data.get("details") });
    revalidatePath(adminAuditPath);
    revalidatePath(adminReportsPath);
    return { status: "success", message: "Your private report was submitted for administrator review." };
  } catch (error) {
    return { status: "error", message: error instanceof GovernanceError ? error.message : "The report could not be saved. Try again." };
  }
}
