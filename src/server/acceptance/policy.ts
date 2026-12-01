import "server-only";

import type { Prisma, PullRequestReference } from "@prisma/client";
import { z } from "zod";
import { ownerSubmissionScope } from "@/server/discovery/owner-scope";
import { isHeadSha } from "@/server/github/delivery-adapter";

export const submittedAssignment = { status: "SUBMITTED_FOR_VERIFICATION", identityUnlocked: true } as const;
export const reviewReady = {
  state: "TECHNICAL_REVIEW", assignments: { some: { ...submittedAssignment, pullRequest: { is: {
    state: "OPEN", isDraft: false, gitleaksStatus: "PASSED", ciStatus: "PASSED", submittedHeadSha: { not: null }, verifiedHeadSha: { not: null },
  } } } },
} as const satisfies Prisma.ProjectWhereInput;

export function technicalScope(userId: string, admin: boolean): Prisma.ProjectWhereInput {
  return {
    assignments: { none: { developerId: userId } },
    NOT: { submission: ownerSubmissionScope(userId) },
    ...(admin ? {} : { OR: [
      { submission: { intakeReviewerId: userId } },
      { specifications: { some: { isActiveApproved: true, techApprovedById: userId } } },
    ] }),
  };
}

export function acceptanceScope(userId: string): Prisma.ProjectWhereInput {
  return { submission: ownerSubmissionScope(userId), assignments: { none: { developerId: userId } } };
}

type Evidence = Pick<PullRequestReference, "headSha" | "verifiedHeadSha" | "submittedHeadSha" | "state" | "isDraft" |
  "gitleaksPassed" | "ciChecksPassed" | "gitleaksStatus" | "ciStatus">;
export function isVerifiedSubmission(pull: Evidence | null, expected: unknown): boolean {
  return !!pull && isHeadSha(expected) && pull.headSha === expected && pull.verifiedHeadSha === expected &&
    pull.submittedHeadSha === expected && pull.state === "OPEN" && !pull.isDraft && pull.gitleaksPassed && pull.ciChecksPassed &&
    pull.gitleaksStatus === "PASSED" && pull.ciStatus === "PASSED";
}

const ownerText = z.string().trim().min(1).max(1200).refine(text =>
  !/(?:\bhttps?:\/\/|\bwww\.|\bgithub\.com\b|\bgithub_pat_|\bgh[pousr]_|\bsk-[a-z0-9_-]{12,}|\b[a-f0-9]{40}\b|-----begin [^-]+ key|\b(?:password|token|secret|authorization)\s*[:=]|[a-z0-9_.+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.test(text),
  "Use plain-language text without links, credentials, email addresses, or commit IDs.",
);
export const ownerSummarySchema = z.strictObject({
  whatBuilt: ownerText, howToReview: ownerText, criteria: z.array(ownerText).min(1).max(100),
});
export type OwnerSummary = z.infer<typeof ownerSummarySchema>;
export const reviewInputSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("APPROVE"), rationale: z.string().trim().min(1).max(2000), summary: ownerSummarySchema }),
  z.strictObject({ decision: z.literal("CHANGES"), criterion: z.number().int().min(0).max(100),
    rationale: z.string().trim().min(1).max(2000), nextStep: z.string().trim().min(1).max(1200) }),
]);
export const ownerInputSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("ACCEPT"), confirmed: z.literal(true) }),
  z.strictObject({ decision: z.literal("REVISE"), note: ownerText }),
  z.strictObject({ decision: z.literal("FINISH") }),
]);

export function defectWindowEnd(completedAt: Date, agreed: boolean) {
  if (!agreed) return null;
  const end = new Date(completedAt);
  end.setUTCDate(end.getUTCDate() + 14);
  return end;
}
