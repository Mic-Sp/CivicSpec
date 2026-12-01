import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { safeProfile } from "./publication-data";

export async function claimFixture(db: PrismaClient, passwordHash?: string) {
  const run = randomUUID();
  const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@civicspec.local" }, select: { id: true } });
  const template = await db.repositoryTemplate.findUniqueOrThrow({ where: { slug: "nextjs-ts-starter" }, select: { id: true } });
  const roles = ["mission", "partner", "general", "unready", "owner"] as const;
  const ids = Object.fromEntries(roles.map(role => [role, `claim_${role}_${run}`])) as Record<typeof roles[number], string>;
  const at = new Date(Date.now() - 60000);
  for (const name of roles) {
    const id = ids[name];
    const githubUsername = `test-${name}-${run.slice(0, 12)}`;
    await db.user.create({ data: {
      id, email: `${id}@civicspec.local`, displayName: "Synthetic claim participant", passwordHash,
      roles: { create: { role: name === "owner" ? "PROBLEM_OWNER" : "DEVELOPER" } },
      developerProfile: name === "owner" ? undefined : { create: {
        githubUsername, githubUserId: `fixture:${id}`, githubVerifiedAt: at, skills: [], interests: [],
      } },
      sandboxCalibrations: name === "mission" || name === "general" ? { create: {
        githubUsername, passed: true, testsPassed: true, secretsClean: true, workflowValid: true,
        prNumber: 1, headSha: "1".repeat(40), branchName: "fixture/sandbox", evaluatedAt: at,
      } } : undefined,
      priorityEligibility: name === "mission" ? { create: {
        status: "VERIFIED", verifiedById: admin.id, verifiedAt: at, attestationNote: "PRIVATE_CLAIM_PRIORITY",
      } } : undefined,
      partnerReferrals: name === "partner" || name === "mission" ? { create: {
        status: "VERIFIED", consentRecorded: true, verifiedById: admin.id, verifiedAt: at,
        partnerOrgName: "PRIVATE_CLAIM_PARTNER", cohortLabel: "PRIVATE_CLAIM_COHORT",
      } } : undefined,
    } });
  }
  const submission = await db.problemSubmission.create({ data: {
    ownerId: ids.owner, title: "PRIVATE_CLAIM_SUBMISSION",
    sourceRecords: { create: { sequenceNumber: 1, inputMode: "CHAT", authorRole: "STAKEHOLDER", content: "PRIVATE_CLAIM_TRANSCRIPT" } },
  } });
  const project = async (windows: { missionWindowOpens: Date; partnerWindowOpens: Date; generalWindowOpens: Date }, local = false) => {
    const key = randomUUID();
    return db.project.create({ data: {
      opaqueSlug: `CS-${BigInt(`0x${key.replaceAll("-", "")}`).toString().slice(0, 24)}`,
      category: "PRIVATE_CLAIM_CATEGORY",
      requiredSkills: ["PRIVATE_CLAIM_SKILLS"],
      maintenanceOwner: "PRIVATE_CLAIM_MAINTAINER",
      submissionId: submission.id, templateId: template.id, publishedAt: at, state: "PUBLISHED",
      anonymousProfile: { create: { ...safeProfile, publishedAt: at, anonymizedAt: at, anonymizedById: admin.id } },
      routingPolicy: { create: { ...windows, updatedById: admin.id } },
      repository: { create: {
        templateId: template.id, githubRepoId: `${local ? "synthetic:" : "fixture:"}${key}`,
        githubOwner: "PRIVATE_CLAIM_REPO_OWNER", githubRepoName: "PRIVATE_CLAIM_REPO_NAME",
        isPrivate: true, gitleaksVerified: true, ciWorkflowVerified: true, branchRulesVerified: true, runbookVerified: true, verifiedAt: at,
      } },
      specifications: { create: {
        versionNumber: 2, isActiveApproved: true, ownerConfirmedAt: at, techApprovedAt: at, techApprovedById: admin.id,
        title: "PRIVATE_CLAIM_SPEC", problemStatement: "PRIVATE_CLAIM_PROBLEM", objective: "PRIVATE_CLAIM_OBJECTIVE", targetUsers: "PRIVATE_CLAIM_TARGETS",
        scopeInclusions: [], scopeExclusions: [], technicalConstraints: [], deliverables: [], acceptanceCriteria: [],
        testingRequirements: "Test fixture", securityNotes: "Test fixture", documentationReqs: "Test fixture",
        definitionOfDone: "Test fixture", plainLanguageSummary: "Test fixture",
      } },
    } });
  };
  const cleanup = async () => {
    await db.project.deleteMany({ where: { submissionId: submission.id } });
    await db.problemSubmission.delete({ where: { id: submission.id } });
    await db.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  };
  return { ids, project, cleanup };
}
