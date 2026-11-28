"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { hasIntakeReviewRole } from "@/lib/intake-review";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { createReviewService, ReviewError, ReviewUnavailable } from "@/server/review/service";

export type ReviewState = { status: string; message: string; version?: number };

export async function reviewAction(kind: "claim" | "save" | "clarify" | "eligibility", id: string, expectedUserId: string,
  previous: ReviewState, form: FormData): Promise<ReviewState> {
  const path = `/app/review/${encodeURIComponent(id)}`;
  let version = previous.version;
  let message: string;
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser();
    if (!user || user.id !== expectedUserId || !hasIntakeReviewRole(user.roles)) throw new ReviewUnavailable();
    if (!await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("intake-review", user.id)) throw new ReviewError("Too many updates. Wait a few minutes before trying again.");
    const service = createReviewService(prisma, async () => user);
    switch (kind) {
      case "claim":
        await service.claim(id);
        message = "Review assigned.";
        break;
      case "save": {
        const payload = form.getAll("draft");
        if (payload.length !== 1 || typeof payload[0] !== "string") throw new ReviewError("Check the specification form and try again.");
        let input: unknown;
        try { input = JSON.parse(payload[0]); }
        catch { throw new ReviewError("Check the specification form and try again."); }
        const versionNumber = await service.save(id, input);
        version = (input as { version: number }).version + 1;
        message = `Specification draft version ${versionNumber} saved.`;
        break;
      }
      case "clarify":
        await service.clarify(id, { version: Number(form.get("version")), feedback: form.get("feedback") });
        message = "Clarification requested. The owner can now update and resubmit the request.";
        break;
      case "eligibility":
        await service.decideEligibility(id, { revision: form.get("revision"), decision: form.get("decision"), notes: form.get("notes") });
        message = "Eligibility decision recorded.";
        break;
      default:
        throw new ReviewUnavailable();
    }
  } catch (error) {
    const denied = error instanceof ReviewUnavailable || error instanceof AuthError;
    return { status: "error", version, message: denied ? "Review item unavailable." : error instanceof ReviewError
      ? error.message : "The update could not be saved. Try again." };
  }
  revalidatePath("/app/review");
  revalidatePath("/app", "layout");
  revalidatePath(path);
  if (kind === "eligibility") {
    revalidatePath(`/app/review/eligibility/${encodeURIComponent(id)}`);
    revalidatePath("/app/owner/eligibility");
  }
  if (kind === "clarify") revalidatePath(`/app/submissions/${encodeURIComponent(id)}`);
  if (kind === "claim") redirect(path);
  return { status: "success", version, message };
}
