"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { acceptancePath, verificationQueuePath } from "@/lib/acceptance";
import { builderDeliveryPath, type BuilderFormState } from "@/lib/builder";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { deliveryAcceptance } from "@/server/acceptance/request";
import { AcceptanceInputError, AcceptanceUnavailable } from "@/server/acceptance/service";

export async function deliveryDecision(
  choice: "approve" | "changes" | "accept" | "revise" | "finish",
  identity: string, id: string, version: number, headSha: string | null, _previous: BuilderFormState, form: FormData,
): Promise<BuilderFormState> {
  const owner = choice === "accept" || choice === "revise" || choice === "finish";
  let target: string;
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const actor = await getCurrentUser();
    if (actor?.id !== identity) throw new AcceptanceUnavailable();
    if (!await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("delivery-decision", actor.id)) {
      throw new AcceptanceInputError("Too many updates. Try again in a few minutes.");
    }
    if (owner) {
      const input = choice === "accept" ? { decision: "ACCEPT", confirmed: form.get("confirmed") === "yes" }
        : choice === "revise" ? { decision: "REVISE", note: form.get("note") } : { decision: "FINISH" };
      const result = await deliveryAcceptance.decideOwner(id, version, input);
      if (result === "STALE") throw new AcceptanceInputError("The deliverable has changed. Open My projects and review the latest status.");
      target = result === "REVISED" ? "/app/owner/projects" : acceptancePath(id);
    } else {
      if ((choice !== "approve" && choice !== "changes") || !headSha) throw new AcceptanceUnavailable();
      const input = choice === "approve" ? { decision: "APPROVE", rationale: form.get("rationale"), summary: {
        whatBuilt: form.get("whatBuilt"), howToReview: form.get("howToReview"), criteria: form.getAll("criterionEvidence"),
      } } : { decision: "CHANGES", criterion: typeof form.get("criterion") === "string" ? Number(form.get("criterion")) : -1,
        rationale: form.get("rationale"), nextStep: form.get("nextStep") };
      if (!await deliveryAcceptance.decideReview(id, version, headSha, input)) {
        throw new AcceptanceInputError("This revision or its check results have changed. Open the implementation queue for the latest status.");
      }
      target = verificationQueuePath;
    }
  } catch (error) {
    return { status: "error", message: error instanceof AcceptanceInputError ? error.message
      : error instanceof AcceptanceUnavailable ? "This decision is no longer available. Refresh your workspace for the latest status."
        : "The decision could not be saved. Try again." };
  }
  revalidatePath("/app/owner/projects");
  revalidatePath(builderDeliveryPath);
  revalidatePath(verificationQueuePath);
  redirect(target);
}
