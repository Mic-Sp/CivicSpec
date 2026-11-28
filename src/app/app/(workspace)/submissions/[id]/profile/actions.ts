"use server";

import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { configuredDiscoveryProvider } from "@/server/ai/discovery-provider";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { requireAuthOrigin } from "@/server/auth/origin";
import { authFormInput } from "@/server/auth/public-validation";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { createInterviewService, InterviewError } from "@/server/discovery/interview";
import { SubmissionUnavailableError } from "@/server/discovery/owner-service";
import { createProfileService, ProfileError } from "@/server/discovery/project-profile";

const fields = z.object({
  version: z.string().regex(/^\d{1,10}$/).transform(Number).pipe(z.number().int().positive()),
  kind: z.enum(["analyze", "confirm", "correct", "help", "submit"]),
  claim: z.string().optional(),
  section: z.string().optional(),
  content: z.string().optional(),
  question: z.string().optional(),
}).strict();

export async function updateDiscovery(
  id: string, expectedUser: string, _state: { status: string; message: string }, form: FormData,
): Promise<{ status: "success" | "error"; message: string }> {
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser();
    if (!user || user.id !== expectedUser || !user.roles.includes("PROBLEM_OWNER")) throw new AuthError(403);
    const parsed = fields.safeParse(authFormInput(form));
    if (!parsed.success) throw new ProfileError("Refresh the request and try again.");
    const { kind, version, claim, section, content, question } = parsed.data;
    const allowed = await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")(
      kind === "analyze" ? "discovery-analysis" : "discovery-account", user.id,
    );
    if (!allowed) throw new ProfileError("Too many requests. Wait a few minutes before trying again.");
    const profile = createProfileService(prisma, async () => user);
    let message: string;
    if (kind === "analyze") {
      message = await profile.analyze(id, version, configuredDiscoveryProvider(), env.AI_MAX_CONTEXT_TOKENS);
    } else if (kind === "submit") {
      const interview = createInterviewService(prisma, async () => user);
      const current = await interview.read(id);
      await interview.change(id, { requestId: randomUUID(), revision: version, mode: current.mode, step: current.step, submit: true });
      message = "Request submitted for human review.";
    } else {
      const input = kind === "confirm" ? { kind, version, claim }
        : kind === "correct" ? { kind, version, section, content, question } : { kind, version };
      message = await profile.update(id, input);
    }
    revalidatePath("/app/submissions");
    revalidatePath("/app", "layout");
    revalidatePath(`/app/submissions/${encodeURIComponent(id)}`);
    revalidatePath(`/app/submissions/${encodeURIComponent(id)}/profile`);
    return { status: "success", message };
  } catch (error) {
    if (error instanceof ProfileError || error instanceof InterviewError) return { status: "error", message: error.message };
    if (error instanceof AuthError || error instanceof SubmissionUnavailableError) return { status: "error", message: "This request is unavailable." };
    return { status: "error", message: "We couldn’t save your update. Try again." };
  }
}
