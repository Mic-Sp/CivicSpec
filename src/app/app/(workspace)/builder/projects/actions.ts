"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { builderProjectsPath, type BuilderFormState } from "@/lib/builder";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { builderClaims } from "@/server/builder/request";
import { builderDelivery } from "@/server/github/delivery-request";
import { ClaimUnavailable } from "@/server/routing/claims";

export async function projectClaimAction(
  operation: "claim" | "release", slug: string, snapshot: number | string, expectedUserId: string,
  _previous: BuilderFormState, form: FormData,
): Promise<BuilderFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser();
    if (!user || user.id !== expectedUserId || !user.roles.includes("DEVELOPER")) throw new AuthError(403);
    const allowed = await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("builder-claims", user.id);
    if (!allowed) return { status: "error", message: "Too many updates. Wait a few minutes and try again." };
    const values = form.getAll("confirmed");
    if (values.length !== 1 || values[0] !== "yes") return { status: "error", message: "Confirm the action before continuing." };

    if (operation === "claim") await builderClaims.claim(slug, snapshot, true);
    else if (operation === "release" && typeof snapshot === "string") {
      await builderClaims.release(slug, snapshot);
      await builderDelivery.reconcileRelease(snapshot).catch(() => false);
      revalidatePath("/app/builder/active");
    }
    else throw new AuthError(403);
  } catch (error) {
    const message = error instanceof AuthError ? "Builder projects are unavailable."
      : error instanceof ClaimUnavailable ? operation === "claim" ? error.message : "This claim is no longer available to release."
        : "The update could not be saved. Try again.";
    return { status: "error", message };
  }
  const detail = `${builderProjectsPath}/${slug}`;
  revalidatePath("/app/builder");
  revalidatePath(builderProjectsPath);
  revalidatePath(detail);
  redirect(operation === "claim" ? detail : builderProjectsPath);
}
