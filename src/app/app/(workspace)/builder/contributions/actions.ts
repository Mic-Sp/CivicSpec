"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { contributionsPath } from "@/lib/acceptance";
import type { BuilderFormState } from "@/lib/builder";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { requireAuthOrigin } from "@/server/auth/origin";
import { portfolio } from "@/server/acceptance/portfolio-request";

export async function changeContributionShare(expectedUserId: string, id: string, enabled: boolean): Promise<BuilderFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const actor = await getCurrentUser();
    if (!actor || actor.id !== expectedUserId || !actor.roles.includes("DEVELOPER") ||
      !await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("delivery-decision", actor.id)) throw new Error("Unavailable");
    await portfolio.setShare(id, enabled);
    revalidatePath(contributionsPath);
    return { status: "success", message: enabled ? "Verification link created." : "Verification link revoked." };
  } catch {
    return { status: "error", message: "The verification link could not be updated." };
  }
}
