"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { builderDeliveryPath, builderProjectsPath, type BuilderFormState } from "@/lib/builder";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { DeliveryError } from "@/server/github/delivery-adapter";
import { builderDelivery } from "@/server/github/delivery-request";

export async function deliveryAction(
  operation: "setup" | "sync" | "submit" | "revoke", actorId: string, assignmentId: string, expectedSha: string | null,
  _state: BuilderFormState, data: FormData,
): Promise<BuilderFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const actor = await getCurrentUser();
    if (!actor || !actor.roles.includes("DEVELOPER") || actor.id !== actorId) throw new AuthError(403);
    const allowed = await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("builder-delivery", actor.id);
    if (!allowed) throw new DeliveryError("Too many delivery updates. Wait a few minutes and try again.");
    let message: string;
    let status: "success" | "error" = "success";
    if (operation === "setup") {
      const result = await builderDelivery.provision(assignmentId);
      message = result === "READY" ? "Private fork setup verified."
        : result === "INVITED" ? "Accept the upstream invitation in GitHub, then check setup again."
          : "Upstream read access verified. Create your personal private fork in GitHub, then check setup again.";
    } else if (operation === "sync") {
      const value = data.get("prNumber");
      if (value !== null && (typeof value !== "string" || !/^\d{1,10}$/.test(value))) {
        throw new DeliveryError("Enter a pull request number.");
      }
      await builderDelivery.sync(assignmentId, value === null ? undefined : Number(value));
      message = "Pull request checks synced.";
    } else if (operation === "submit") {
      const submitted = await builderDelivery.submit(assignmentId, expectedSha);
      status = submitted ? "success" : "error";
      message = submitted ? "Deliverable submitted for verification." : "The revision or its checks changed. Review the latest status and try again.";
    } else if (operation === "revoke") {
      const revoked = await builderDelivery.reconcileRelease(assignmentId);
      status = revoked ? "success" : "error";
      message = revoked ? "Repository access cleanup verified." : "Repository access cleanup could not be verified. The project remains unavailable for reassignment.";
    } else {
      throw new AuthError(403);
    }
    revalidatePath(builderDeliveryPath);
    revalidatePath(builderProjectsPath);
    return { status, message };
  } catch (error) {
    return { status: "error", message: error instanceof DeliveryError ? error.message : "Delivery could not be updated." };
  }
}
