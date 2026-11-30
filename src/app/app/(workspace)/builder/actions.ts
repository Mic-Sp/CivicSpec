"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { BuilderFormState } from "@/lib/builder";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { localBuilderSandbox } from "@/server/builder/request";
import { BuilderInputError, createBuilderService } from "@/server/builder/service";

export async function builderAction(
  kind: "bind" | "start" | "submit", expectedUserId: string, _previous: BuilderFormState, form: FormData,
): Promise<BuilderFormState> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser();
    if (!user || user.id !== expectedUserId || !user.roles.includes("DEVELOPER")) throw new AuthError(403);
    const allowed = await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("builder-readiness", user.id);
    if (!allowed) throw new BuilderInputError("Too many updates. Wait a few minutes and try again.");
    const service = createBuilderService(prisma, async () => user, localBuilderSandbox);
    let message = "";
    switch (kind) {
      case "bind":
        await service.bindLocalHandle(form.get("githubHandle"));
        break;
      case "start":
        await service.start();
        break;
      case "submit":
        if (!await service.submit(form.get("attemptToken"), form.get("solution"))) message = "Checks finished. Review the feedback above and try again.";
        break;
      default:
        throw new AuthError(403);
    }
    revalidatePath("/app/builder");
    revalidatePath("/app/builder/calibration");
    return { status: "success", message };
  } catch (error) {
    return { status: "error", message: error instanceof AuthError ? "Builder readiness is unavailable."
      : error instanceof BuilderInputError ? error.message : "The update could not be saved. Try again." };
  }
}
