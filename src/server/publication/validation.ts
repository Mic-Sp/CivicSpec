import "server-only";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max).refine(value => !value.includes("\u0000"));
const lines = z.array(text(500)).min(1).max(12);
export const revision = z.number().int().positive().max(2147483646);
export const childSchema = z.object({
  requestId: z.uuid(), submissionVersion: revision, version: revision.optional(),
  specificationId: text(128), requirementIds: z.array(text(128)).min(1).max(20).refine(ids => new Set(ids).size === ids.length),
  title: text(160), plainLanguageSummary: text(1200), scopeInclusions: lines, scopeExclusions: lines,
  deliverables: lines, acceptanceCriteria: lines, technicalStack: text(350), testingRequirements: text(700),
  securityNotes: text(700), documentationReqs: text(700), definitionOfDone: text(700),
  templateId: text(128), category: text(100), requiredSkills: z.array(text(80)).min(1).max(12),
  complexity: z.enum(["FOUNDATIONAL", "INTERMEDIATE", "ADVANCED"]),
  estimatedHoursMin: z.number().int().min(1).max(10000), estimatedHoursMax: z.number().int().min(1).max(10000),
  licenseSpdx: z.enum(["MIT", "Apache-2.0", "BSD-3-Clause"]), maintenanceOwner: text(300), deploymentPlan: text(700), handoffTerms: text(700),
}).strict().refine(value => value.estimatedHoursMax >= value.estimatedHoursMin)
  .refine(value => Buffer.byteLength(JSON.stringify(value)) <= 12000);

export const anonymousSchema = z.object({
  publicTitle: text(160), sanitizedProblem: text(1200), sanitizedObjective: text(1000), sanitizedScope: text(1600),
  sanitizedCriteria: text(1600), communityImpact: text(700), dependenciesSummary: text(700), technicalStack: text(350),
  publicCategory: text(100), publicSkills: z.array(text(80)).min(1).max(12), complexity: z.enum(["FOUNDATIONAL", "INTERMEDIATE", "ADVANCED"]),
  estimatedHoursMin: z.number().int().positive().max(10000), estimatedHoursMax: z.number().int().positive().max(10000),
}).strict().refine(value => value.estimatedHoursMax >= value.estimatedHoursMin);
export type AnonymousInput = z.infer<typeof anonymousSchema>;
export type ChildInput = z.infer<typeof childSchema>;
export const readinessKeys = ["ownerEligibilityOk", "scopeAndCriteriaOk", "provenanceVerifiedOk", "anonymizationApproved", "reviewerCapacityBooked", "termsAndLicenseSet", "repoControlsVerified"] as const;
export const readinessLabels: Record<typeof readinessKeys[number], string> = {
  ownerEligibilityOk: "Verified noncommercial owner and project purpose",
  scopeAndCriteriaOk: "Feasible bounded scope, deliverables, and testable criteria",
  provenanceVerifiedOk: "Each requirement is grounded in current evidence or a justified constraint",
  anonymizationApproved: "Anonymous preview reviewed for direct and indirect identity clues",
  reviewerCapacityBooked: "Reviewer capacity reserved for this micro-project",
  termsAndLicenseSet: "Licensing, maintenance, deployment, and handoff terms documented",
  repoControlsVerified: "Private template repository and FREE_FORK_CI controls verified",
};
const evidence = z.object(Object.fromEntries(readinessKeys.map(key => [key, text(700)])) as Record<typeof readinessKeys[number], ReturnType<typeof text>>).strict();
export const signoffSchema = z.object({ version: revision, checks: z.object(Object.fromEntries(readinessKeys.map(key => [key, z.literal(true)])) as Record<typeof readinessKeys[number], z.ZodLiteral<true>>).strict(), evidence }).strict();
export const publishSchema = z.object({ version: revision, missionHours: z.number().int().min(1).max(720), partnerHours: z.number().int().min(1).max(720), rationale: text(700) }).strict();
