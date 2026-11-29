"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { requireAuthOrigin } from "@/server/auth/origin";
import { createAuthRateLimit } from "@/server/auth/rate-limit";
import { PublicationError, PublicationUnavailable, RepositoryVerificationError } from "@/server/publication/service";
import { publicationService } from "@/server/publication/request";
import { readinessKeys } from "@/server/publication/validation";
import type { ReviewState } from "./actions";

type Kind = "create" | "revise" | "approve" | "anonymous" | "repository" | "signoff" | "publish" | "cancel" | "confirm";
const scalar = (form: FormData, name: string) => { const values = form.getAll(name); if (values.length > 1 || values.some(value => typeof value !== "string")) throw new PublicationError("Use each field once and reload the latest form."); return values[0] as string ?? ""; };
const lines = (form: FormData, name: string) => scalar(form, name).split("\n").map(value => value.trim()).filter(Boolean);
function child(form: FormData) {
  return {
    requestId: scalar(form, "requestId"), submissionVersion: Number(scalar(form, "submissionVersion")),
    ...(form.has("version") ? { version: Number(scalar(form, "version")) } : {}), specificationId: scalar(form, "specificationId"), requirementIds: form.getAll("requirementIds"),
    ...Object.fromEntries(["title", "plainLanguageSummary", "technicalStack", "testingRequirements", "securityNotes", "documentationReqs", "definitionOfDone", "templateId", "category", "complexity", "licenseSpdx", "maintenanceOwner", "deploymentPlan", "handoffTerms"].map(name => [name, scalar(form, name)])),
    ...Object.fromEntries(["scopeInclusions", "scopeExclusions", "deliverables", "acceptanceCriteria", "requiredSkills"].map(name => [name, lines(form, name)])),
    estimatedHoursMin: Number(scalar(form, "estimatedHoursMin")), estimatedHoursMax: Number(scalar(form, "estimatedHoursMax")),
  };
}
export async function publicationAction(kind: Kind, id: string, expectedUserId: string, _previous: ReviewState, form: FormData): Promise<ReviewState> {
  let projectId = id;
  let submissionId = "";
  let message = "";
  try {
    requireAuthOrigin(await headers(), env.APP_URL);
    const user = await getCurrentUser(); if (!user || user.id !== expectedUserId) throw new PublicationUnavailable();
    if (!await createAuthRateLimit(prisma, env.AUTH_SECRET ?? "")("project-publication", user.id)) throw new PublicationError("Too many changes. Wait a few minutes before trying again.");
    const version = Number(scalar(form, "version"));
    switch (kind) {
      case "create": projectId = await publicationService.create(id, child(form)); submissionId = id; message = "Child micro-project created."; break;
      case "revise": await publicationService.revise(id, child(form)); message = "New child specification revision saved; renewed approvals are required."; break;
      case "approve": await publicationService.approve(id, version, scalar(form, "rationale"), scalar(form, "reviewed") === "on"); message = "Specification approved. The owner must confirm this exact revision."; break;
      case "anonymous": await publicationService.saveAnonymous(id, version, {
        ...Object.fromEntries(["publicTitle", "sanitizedProblem", "sanitizedObjective", "sanitizedScope", "sanitizedCriteria", "communityImpact", "dependenciesSummary", "technicalStack", "publicCategory", "complexity"].map(name => [name, scalar(form, name)])),
        publicSkills: lines(form, "publicSkills"), estimatedHoursMin: Number(scalar(form, "estimatedHoursMin")), estimatedHoursMax: Number(scalar(form, "estimatedHoursMax")),
      }); message = "Anonymous profile passed identity checks and was saved."; break;
      case "repository": await publicationService.verifyRepository(id, version); message = "Private repository controls verified against GitHub."; break;
      case "signoff": await publicationService.signoff(id, { version, checks: Object.fromEntries(readinessKeys.map(key => [key, scalar(form, key) === "on"])), evidence: Object.fromEntries(readinessKeys.map(key => [key, scalar(form, `${key}Evidence`)])) }); message = "Readiness sign-off recorded for this exact revision."; break;
      case "publish": await publicationService.publish(id, { version, missionHours: Number(scalar(form, "missionHours")), partnerHours: Number(scalar(form, "partnerHours")), rationale: scalar(form, "rationale") }); message = "Published into sequential routing. Publication does not make the private repository public."; break;
      case "cancel": await publicationService.cancel(id, version); message = "Child micro-project cancelled."; break;
      case "confirm": await publicationService.confirm(id, version, scalar(form, "specificationId"), scalar(form, "accepted") === "on"); message = "This exact specification and participation terms are confirmed."; break;
      default: throw new PublicationUnavailable();
    }
    if (!submissionId) submissionId = (await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { submissionId: true } })).submissionId;
  } catch (error) {
    return { status: "error", message: error instanceof PublicationError || error instanceof RepositoryVerificationError ? error.message : "This project update is unavailable. Reload the current view and try again." };
  }
  revalidatePath("/app", "layout");
  revalidatePath(`/app/review/${encodeURIComponent(submissionId)}`);
  revalidatePath(`/app/submissions/${encodeURIComponent(submissionId)}`);
  revalidatePath(`/app/projects/${encodeURIComponent(projectId)}/confirm`);
  revalidatePath("/app/owner/projects");
  if (kind === "create") redirect(`/app/review/${encodeURIComponent(submissionId)}#child-${encodeURIComponent(projectId)}`);
  return { status: "success", message };
}
