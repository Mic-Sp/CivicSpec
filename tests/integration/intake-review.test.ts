import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient, type RoleType } from "@prisma/client";
import { questions } from "../../src/lib/discovery";
import type { ReviewDraftInput } from "../../src/lib/intake-review";
import { createInterviewService } from "../../src/server/discovery/interview";
import { createProfileService } from "../../src/server/discovery/project-profile";
import { createReviewService, ReviewUnavailable } from "../../src/server/review/service";

loadEnvConfig(process.cwd());

test("intake review and parent specification revisions in PostgreSQL", async context => {
  const prisma = new PrismaClient();
  const [owner, reviewer, other, admin, builder] = Array.from({ length: 5 }, () => randomUUID());
  const users = [owner, reviewer, other, admin, builder];
  const [id, contested, unacknowledged, escalated] = Array.from({ length: 4 }, () => randomUUID());
  const submissions = [id, contested, unacknowledged, escalated];
  const [org, self, commercial] = Array.from({ length: 3 }, () => randomUUID());
  const organizations = [org, self, commercial];
  const templateId = randomUUID();
  const resolve = (id: string, roles: RoleType[]) => async () => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Intake Review", roles });
  const reviewerService = createReviewService(prisma, resolve(reviewer, ["REVIEWER"]));
  const otherService = createReviewService(prisma, resolve(other, ["REVIEWER"]));
  const adminService = createReviewService(prisma, resolve(admin, ["ADMIN", "PROBLEM_OWNER"]));
  const ownerRole = resolve(owner, ["PROBLEM_OWNER"]);
  const ownerService = createReviewService(prisma, ownerRole);
  const source = randomUUID();
  const foreignSource = randomUUID();
  const draft = (version: number): ReviewDraftInput => ({
    version, title: "Draft intake scope", plainLanguageSummary: "A checklist for the next shift.",
    problemStatement: "", objective: "", targetUsers: "", scopeInclusions: ["One shift"], scopeExclusions: ["Payments"],
    technicalStack: "TypeScript", technicalConstraints: [], deliverables: [],
    acceptanceCriteria: ["Confirmed items appear in the handoff"], testingRequirements: "",
    securityNotes: "", documentationReqs: "", definitionOfDone: "", templateId,
    requirements: [
      { statement: "Save checklist state", origin: "SOURCE", sourceIds: [source], rationale: "" },
      { statement: "Provide keyboard access", origin: "SYSTEM", sourceIds: [], rationale: "Meet accessibility requirements." },
    ],
  });
  try {
    const roles: RoleType[][] = [["PROBLEM_OWNER"], ["REVIEWER"], ["REVIEWER"], ["ADMIN", "PROBLEM_OWNER"], ["DEVELOPER"]];
    await prisma.user.createMany({ data: users.map(id => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Intake Review" })) });
    await prisma.userRole.createMany({ data: users.flatMap((userId, i) => roles[i].map(role => ({ userId, role }))) });
    for (const [id, userId] of [[org, owner], [self, admin], [commercial, owner]]) {
      await prisma.organization.create({ data: {
        id, legalName: "Synthetic Attestation", noncommercialAttest: true,
        category: id === commercial ? "COMMERCIAL_DEFERRED" : "COMMUNITY_GROUP",
        members: { create: { userId } },
      } });
    }
    await prisma.repositoryTemplate.create({ data: {
      id: templateId, slug: `test-${templateId}`, displayName: "Test stack", language: "TypeScript",
      framework: "Next", githubTemplateRepo: "example/unused", templateVersion: "1",
    } });
    for (const request of submissions) {
      await prisma.problemSubmission.create({ data: {
        id: request, title: "Synthetic queued request", ownerId: owner, organizationId: org,
        privacyNoticeAckAt: request === unacknowledged ? null : new Date(),
        state: request === escalated ? "DRAFT" : "SUBMITTED",
        aiEscalationReason: request === escalated ? "CONTEXT_OVERFLOW" : null,
        draftState: { create: { preferredMode: "WIZARD" } },
        sourceRecords: { create: questions.map((question, index) => ({
          id: index === 0 && request === id ? source : index === 0 && request === contested ? foreignSource : undefined,
          authorRole: "STAKEHOLDER", authorUserId: owner, content: "An original private answer.",
          inputMode: index % 2 ? "CHAT" : "WIZARD", sequenceNumber: index + 1, questionKey: question.key, questionText: question.text,
        })) },
      } });
    }

    await context.test("role and assignment checks precede private context access and edits", async () => {
      for (const service of [ownerService, createReviewService(prisma, resolve(builder, ["DEVELOPER"]))]) {
        await assert.rejects(service.queue(), ReviewUnavailable);
        await assert.rejects(service.read(id), ReviewUnavailable);
        await assert.rejects(service.readEligibility(org), ReviewUnavailable);
        await assert.rejects(service.claim(id), ReviewUnavailable);
        await assert.rejects(service.save(id, draft(1)), ReviewUnavailable);
      }
      const queue = await reviewerService.queue();
      assert.equal(queue.requests.find(item => item.id === escalated)?.flag, "Context limit exceeded");
      assert.equal(queue.requests.some(item => item.id === unacknowledged), false);
      assert.ok(!JSON.stringify(queue).includes("original private answer"));
      await assert.rejects(reviewerService.read(id), ReviewUnavailable);
      await reviewerService.claim(id);
      await reviewerService.claim(id);
      assert.equal((await reviewerService.read(id)).sources.length, 4);
      assert.equal((await adminService.read(id)).sources.length, 4);
      await assert.rejects(otherService.read(id), ReviewUnavailable);
      await assert.rejects(adminService.read(unacknowledged), ReviewUnavailable);
      assert.equal(await prisma.auditEvent.count({ where: { entityId: id, action: "INTAKE_REVIEW_CLAIMED" } }), 1);
      const attempts = await Promise.allSettled([reviewerService.claim(contested), otherService.claim(contested)]);
      assert.equal(attempts.filter(attempt => attempt.status === "fulfilled").length, 1);
    });

    await context.test("eligibility decisions audit the reviewer, enforce current attestations, and reject self-verification", async () => {
      const decide = async (id: string, decision: string, service = reviewerService) => service.decideEligibility(id, {
        revision: (await prisma.organization.findUniqueOrThrow({ where: { id } })).updatedAt.toISOString(),
        decision, notes: "Reviewed synthetic eligibility documentation.",
      });
      await assert.rejects(decide(self, "VERIFIED", adminService), ReviewUnavailable);
      await assert.rejects(decide(commercial, "VERIFIED"), /must be deferred/);
      await decide(commercial, "DEFERRED", adminService);
      await decide(org, "NEEDS_INFO");
      await decide(org, "VERIFIED");
      const row = await prisma.organization.findUniqueOrThrow({ where: { id: org } });
      assert.equal(row.verifiedById, reviewer);
      assert.ok(row.verifiedAt);
      assert.match(row.reviewNotes!, /synthetic eligibility/);
      const audit = await prisma.auditEvent.findMany({ where: { entityId: org, action: "OWNER_ELIGIBILITY_REVIEWED" }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(audit.map(item => item.metadata), [
        { previousStatus: "PENDING", decision: "NEEDS_INFO" }, { previousStatus: "NEEDS_INFO", decision: "VERIFIED" },
      ]);
      assert.ok(audit.every(item => item.actorId === reviewer));
    });

    await context.test("specification saves preserve versions, verify scoped links, and create no child projects", async () => {
      const view = await reviewerService.read(id);
      const form = draft(view.version);
      for (const otherId of [foreignSource, "missing"]) {
        await assert.rejects(reviewerService.save(id, { ...form, requirements: [{ ...form.requirements[0], sourceIds: [otherId] }] }), /unavailable evidence/);
      }
      await prisma.discoverySourceRecord.update({ where: { id: source }, data: { isRedacted: true } });
      await assert.rejects(reviewerService.save(id, form), /unavailable evidence/);
      await prisma.discoverySourceRecord.update({ where: { id: source }, data: { isRedacted: false } });
      assert.equal(await reviewerService.save(id, form), 1);
      await assert.rejects(reviewerService.save(id, form), /newer revision/);
      const current = await reviewerService.read(id);
      assert.equal(await adminService.save(id, { ...draft(current.version), plainLanguageSummary: "Version two" }), 2);
      const specs = await prisma.specification.findMany({ where: { submissionId: id }, orderBy: { versionNumber: "asc" }, include: { requirements: { orderBy: { code: "asc" }, include: { sources: true } } } });
      assert.equal(specs.length, 2);
      assert.equal(specs[0].plainLanguageSummary, form.plainLanguageSummary);
      assert.equal(specs[1].plainLanguageSummary, "Version two");
      assert.ok(specs.every(spec => !spec.isActiveApproved && spec.projectId === null && spec.templateId === templateId));
      assert.equal(specs[0].requirements[0].sources[0].sourceRecordId, source);
      assert.equal(specs[0].requirements[0].sources[0].verifiedByHuman, false);
      assert.equal(specs[0].requirements[1].constraintOrigin, "SYSTEM");
      assert.equal(await prisma.project.count({ where: { submissionId: id } }), 0);
    });

    await context.test("clarification is owner-visible and permits a corrected resubmission without changing prior sources", async () => {
      const view = await reviewerService.read(id);
      await reviewerService.clarify(id, { version: view.version, feedback: "Which volunteers handle the final handoff?" });
      const profile = createProfileService(prisma, ownerRole);
      const ownerView = await profile.read(id);
      assert.equal(ownerView.state, "CLARIFICATION_REQUIRED");
      assert.equal(ownerView.clarification, "Which volunteers handle the final handoff?");
      assert.equal(ownerView.editable, true);
      await assert.rejects(reviewerService.save(id, draft(ownerView.version)), /owner must submit/);
      const interview = createInterviewService(prisma, ownerRole);
      const revised = await interview.change(id, { requestId: randomUUID(), revision: ownerView.version, mode: "WIZARD", step: 5,
        answer: { key: "need", content: "Two volunteers handle the handoff.", replaces: source } });
      assert.equal(revised.sources.find(record => record.id === source)?.content, "An original private answer.");
      const submitted = await interview.change(id, { requestId: randomUUID(), revision: revised.revision, mode: "WIZARD", step: 5, submit: true });
      assert.equal(submitted.state, "SUBMITTED");
      assert.equal((await reviewerService.read(id)).spec?.versionNumber, 2);
      assert.equal(await prisma.specification.count({ where: { submissionId: id } }), 2);
    });
  } finally {
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...submissions, ...organizations] } } });
    await prisma.problemSubmission.deleteMany({ where: { id: { in: submissions } } });
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.repositoryTemplate.deleteMany({ where: { id: templateId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
