import { randomUUID } from "node:crypto";
import type { PrismaClient, ProjectState } from "@prisma/client";
import { safeProfile } from "./publication-data";

export async function catalogFixture(db: PrismaClient) {
  const token = randomUUID().replaceAll("-", "");
  const privateName = `Private Cedar Collective ${token}`;
  const email = `private-owner-${token}@example.invalid`;
  const user = await db.user.create({ data: { email, displayName: `Private Person ${token}`,
    priorityEligibility: { create: { attestationNote: `PRIVATE_TIER_${token}` } },
    partnerReferrals: { create: { partnerOrgName: `PRIVATE_PARTNER_${token}` } },
  } });
  const org = await db.organization.create({ data: { legalName: privateName, category: "COMMUNITY_GROUP", noncommercialAttest: true } });
  const submission = await db.problemSubmission.create({ data: { ownerId: user.id, organizationId: org.id, title: `PRIVATE_SUBMISSION_${token}`,
    sourceRecords: { create: { sequenceNumber: 1, inputMode: "CHAT", authorRole: "STAKEHOLDER", content: `PRIVATE_TRANSCRIPT_${token}` } } } });
  const template = await db.repositoryTemplate.create({ data: { slug: `private-template-${token}`, displayName: privateName, language: privateName, framework: email,
    templateVersion: `PRIVATE_VERSION_${token}`, githubTemplateRepo: `private-org-${token}/private-template` } });
  const past = new Date("2026-01-01T00:00:00Z");
  const future = new Date("2090-01-01T00:00:00Z");
  const ids: string[] = [];
  async function project(state: ProjectState, release: Date | null = past, reviewed = true, profile = true) {
    const row = await db.project.create({ data: { submissionId: submission.id, state, publishedAt: past,
      templateId: template.id, category: privateName, requiredSkills: [email], maintenanceOwner: privateName,
      licenseSpdx: "MIT", anonymousProfile: profile ? { create: { ...safeProfile,
        publicTitle: "Rotating task checklist", sanitizedObjective: `Keep shared tasks visible. Catalogneedle${token}`,
        publishedAt: past, catalogAvailableAt: release, anonymizedAt: reviewed ? past : null, anonymizedById: reviewed ? user.id : null,
      } } : undefined,
    } });
    ids.push(row.id); return row;
  }
  const visible = await project("PUBLISHED");
  const early = await project("PUBLISHED", future);
  const draft = await project("DRAFT");
  const cancelled = await project("CANCELLED");
  const unreviewed = await project("PUBLISHED", past, false);
  const noProfile = await project("PUBLISHED", null, true, false);
  await db.repositoryReference.create({ data: { projectId: visible.id, templateId: template.id,
    githubRepoId: `private-repo-${token}`, githubOwner: `private-org-${token}`, githubRepoName: `private-path-${token}` } });
  const forbidden = [privateName, email, user.displayName, user.id, org.id, submission.id, template.id,
    `PRIVATE_TIER_${token}`, `PRIVATE_PARTNER_${token}`, `PRIVATE_TRANSCRIPT_${token}`, `PRIVATE_SUBMISSION_${token}`,
    `private-org-${token}`, `private-path-${token}`, `PRIVATE_VERSION_${token}`];
  async function cleanup() {
    await db.project.deleteMany({ where: { id: { in: ids } } });
    await db.problemSubmission.delete({ where: { id: submission.id } });
    await db.organization.delete({ where: { id: org.id } });
    await db.repositoryTemplate.delete({ where: { id: template.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  return { visible, early, draft, cancelled, unreviewed, noProfile, project, past, future, token, forbidden, cleanup };
}
