import { randomUUID } from "node:crypto";
import { PrismaClient, type RoleType } from "@prisma/client";
import { createPublicationService, immutablePublicationActions } from "../../src/server/publication/service";
import type { RepositoryProof, RepositoryVerifier } from "../../src/server/github/publication-verifier";
import type { ChildInput } from "../../src/server/publication/validation";

export { safeProfile } from "./publication-data";
export function fixtureProof(slug: string, templateRepo = "synthetic-org/checklist-template"): RepositoryProof {
  return { githubRepoId: `fixture-${slug}`, githubOwner: "synthetic-org", githubRepoName: `${slug.toLowerCase()}-workspace`, headSha: "a".repeat(40), workflowSha: "b".repeat(40), runbookSha: "c".repeat(40),
    templateRepo, templateVersion: "v1", controlsHash: "d".repeat(64) };
}
export async function publicationFixture(db: PrismaClient, passwordHash?: string) {
  const users: string[] = Array.from({ length: 5 }, () => randomUUID());
  const [owner, reviewer, other, admin, builder] = users;
  const roles: RoleType[][] = [["PROBLEM_OWNER"], ["REVIEWER"], ["REVIEWER"], ["ADMIN"], ["DEVELOPER"]];
  const [organizationId, submissionId, templateId, sourceId] = Array.from({ length: 4 }, () => randomUUID());
  for (const [i, id] of users.entries()) await db.user.create({ data: { id, email: `publication-${id}@civicspec.local`, displayName: i === 0 ? "Mara Willow" : `Synthetic Staff ${i}`, passwordHash,
    roles: { create: roles[i].map(role => ({ role })) }, preference: { create: { activeRole: roles[i][0] } },
    priorityEligibility: { create: { attestationNote: "PRIVATE_PRIORITY_SENTINEL" } }, partnerReferrals: { create: { partnerOrgName: "PRIVATE_REFERRAL_SENTINEL" } },
  } });
  await db.organization.create({ data: { id: organizationId, legalName: "Cedar Lantern Collective", websiteUrl: "https://cedarlantern.example", einOrRegistration: "12-3456789",
    category: "COMMUNITY_GROUP", noncommercialAttest: true, eligibilityStatus: "VERIFIED", members: { create: { userId: owner } } } });
  await db.repositoryTemplate.create({ data: { id: templateId, slug: `publication-${templateId}`, displayName: "Synthetic checklist template", language: "TypeScript", framework: "Node",
    githubTemplateRepo: "synthetic-org/checklist-template", templateVersion: "v1" } });
  await db.problemSubmission.create({ data: { id: submissionId, ownerId: owner, organizationId, intakeReviewerId: reviewer, title: "Private shift handoff request", state: "SPECIFICATION_REVIEW", privacyNoticeAckAt: new Date(),
    sourceRecords: { create: { id: sourceId, authorRole: "STAKEHOLDER", authorUserId: owner, inputMode: "WIZARD", sequenceNumber: 1, questionKey: "need", questionText: "What outcome would help?", questionVersion: "discovery-v1", content: "Keep checked tasks visible for the next shift." } },
  } });
  const spec = await db.specification.create({ data: { submissionId, versionNumber: 1, title: "Parent shift scope", problemStatement: "Tasks can be missed.", objective: "Show completed tasks.", targetUsers: "Volunteers",
    technicalStack: "TypeScript", scopeInclusions: ["Checklist"], scopeExclusions: ["Payments"], technicalConstraints: [], deliverables: ["A checklist"], acceptanceCriteria: ["State persists"], testingRequirements: "Test save and reload.", securityNotes: "No sensitive records.", documentationReqs: "Document setup and handoff.", definitionOfDone: "Criteria pass.", plainLanguageSummary: "A shared checklist for the next shift.",
    requirements: { create: [{ code: "REQ-01", statement: "Keep checked tasks visible after reload.", sources: { create: { sourceRecordId: sourceId } } }, { code: "REQ-02", statement: "Support keyboard operation.", constraintOrigin: "SYSTEM", constraintRationale: "Meet accessibility requirements." }] },
  }, include: { requirements: true } });
  const resolve = (id: string) => async () => ({ id, email: `publication-${id}@civicspec.local`, displayName: id === owner ? "Mara Willow" : "Synthetic Staff", roles: roles[users.indexOf(id)] });
  let controlsChanged = false;
  const verifier: RepositoryVerifier = { verify: async input => ({ ...fixtureProof(input.slug, input.templateRepo), controlsHash: controlsChanged ? "e".repeat(64) : "d".repeat(64) }) };
  const service = (id = reviewer) => createPublicationService(db, resolve(id), { governanceMode: "FREE_FORK_CI", githubOrganization: "synthetic-org", verifier });
  async function input(): Promise<ChildInput> { return {
    requestId: randomUUID(), submissionVersion: (await db.problemSubmission.findUniqueOrThrow({ where: { id: submissionId } })).version, specificationId: spec.id,
    requirementIds: spec.requirements.map(req => req.id), title: "Small shift checklist", plainLanguageSummary: "Keep completed tasks visible to the next shift.",
    scopeInclusions: ["One shared checklist"], scopeExclusions: ["Payments and personal records"], deliverables: ["Checklist with saved state"], acceptanceCriteria: ["Checked tasks stay checked after reload"],
    technicalStack: "TypeScript", testingRequirements: "Test save, reload, and keyboard operation.", securityNotes: "No sensitive records; low-risk scope.", documentationReqs: "Setup, tests, and handoff instructions.", definitionOfDone: "All criteria and tests pass.",
    templateId, category: "Workflow", requiredSkills: ["TypeScript"], complexity: "FOUNDATIONAL", estimatedHoursMin: 4, estimatedHoursMax: 8,
    licenseSpdx: "MIT", maintenanceOwner: "The intake coordinator", deploymentPlan: "Document a local setup and an approved host.", handoffTerms: "Transfer documentation; responsibility ends at completion without an added defect window.",
  }; }
  const version = async (id: string) => (await db.project.findUniqueOrThrow({ where: { id } })).version;
  const children = async () => db.project.findMany({ where: { submissionId }, select: { id: true } });
  async function cleanup() {
    const ids = (await children()).map(row => row.id);
    await db.auditEvent.deleteMany({ where: { entityId: { in: [...ids, submissionId] }, action: { notIn: immutablePublicationActions } } });
    // Publication ledger events intentionally survive deletion of synthetic entities; actor FK anonymization is permitted.
    await db.project.deleteMany({ where: { submissionId } });
    await db.problemSubmission.delete({ where: { id: submissionId } });
    await db.organization.delete({ where: { id: organizationId } });
    await db.repositoryTemplate.delete({ where: { id: templateId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  return { users, owner, reviewer, other, admin, builder, organizationId, submissionId, templateId, sourceId, spec, resolve, service, verifier, input, version, cleanup,
    setControlsChanged: (value: boolean) => { controlsChanged = value; } };
}
