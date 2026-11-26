import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { questions, type DiscoverySource } from "../../src/lib/discovery";
import { sectionQuestions } from "../../src/lib/project-profile";
import { offlineProvider, outputReserve } from "../../src/server/ai/discovery-provider";
import { createInterviewService } from "../../src/server/discovery/interview";
import { claimReference, createProfileService } from "../../src/server/discovery/project-profile";
import { SubmissionUnavailableError } from "../../src/server/discovery/owner-service";

loadEnvConfig(process.cwd());

test("profile and generation persistence in PostgreSQL", async context => {
  const prisma = new PrismaClient();
  const owner = randomUUID();
  const other = randomUUID();
  const id = randomUUID();
  const organizationId = randomUUID();
  const user = (id: string) => async () => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Profile Owner", roles: ["PROBLEM_OWNER" as const] });
  const service = createProfileService(prisma, user(owner));
  const interview = createInterviewService(prisma, user(owner));
  const edit = async () => {
    const draft = await interview.read(id);
    return interview.change(id, { requestId: randomUUID(), revision: draft.revision, mode: "WIZARD", step: 2,
      answer: { key: "workflow", content: "Volunteers share a paper checklist.", replaces: null } });
  };
  try {
    await prisma.user.createMany({ data: [owner, other].map(id => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Profile Owner" })) });
    await prisma.userRole.createMany({ data: [owner, other].map(userId => ({ userId, role: "PROBLEM_OWNER" })) });
    await prisma.organization.create({ data: { id: organizationId,
      legalName: "Synthetic Profile Group", category: "COMMUNITY_GROUP", noncommercialAttest: true, eligibilityStatus: "VERIFIED",
      members: { create: { userId: owner } },
    } });
    await prisma.problemSubmission.create({ data: { id, ownerId: owner, organizationId, title: "Synthetic Profile Request", privacyNoticeAckAt: new Date(),
      draftState: { create: { preferredMode: "WIZARD" } }, sourceRecords: { create: {
        authorRole: "STAKEHOLDER", authorUserId: owner, inputMode: "CHAT", questionKey: "need", questionText: questions[0].text,
        sequenceNumber: 1, content: "The old process misses volunteer shifts.",
      } },
    } });

    await context.test("unauthorized owners are denied before model invocation or mutations", async () => {
      const foreign = createProfileService(prisma, user(other));
      await assert.rejects(foreign.read(id), SubmissionUnavailableError);
      await assert.rejects(foreign.analyze(id, 1, offlineProvider, 32000), SubmissionUnavailableError);
      await assert.rejects(foreign.update(id, { kind: "help", version: 1 }), SubmissionUnavailableError);
    });

    await context.test("overflow flags the draft and keeps all original evidence without generation", async () => {
      await edit();
      const before = await service.read(id);
      await service.analyze(id, before.version, { ...offlineProvider, async countInput(input) {
        assert.deepEqual(input.sources, before.sources);
        return 400;
      }, async generate() { assert.fail("generation started after overflow"); } }, outputReserve + 399);
      const view = await service.read(id);
      assert.match(view.escalation!, /exceeds the analysis limit/);
      assert.deepEqual(view.sources, before.sources);
      assert.equal(view.profileRevision, before.profileRevision);
      assert.equal((await prisma.problemSubmission.findUniqueOrThrow({ where: { id } })).aiEscalationReason, "CONTEXT_OVERFLOW");
    });

    await context.test("malformed model output does not replace the profile or save raw response text", async () => {
      const before = await service.read(id);
      await service.analyze(id, before.version, { ...offlineProvider, async generate() { return { invalid: "PRIVATE_RESPONSE_MARKER" }; } }, 32000);
      const after = await service.read(id);
      assert.equal(after.profileRevision, before.profileRevision);
      assert.deepEqual(after.sources, before.sources);
      assert.match(after.escalation!, /could not be verified/);
      assert.doesNotMatch(JSON.stringify(await prisma.auditEvent.findMany({ where: { entityId: id } })), /PRIVATE_RESPONSE_MARKER|misses volunteer shifts/);
    });

    await context.test("late analysis is discarded after a concurrent stakeholder save", async () => {
      const before = await service.read(id);
      const result = await service.analyze(id, before.version, { ...offlineProvider, async generate(request) {
        assert.deepEqual(request.profile, before.profile);
        const current = await interview.read(id);
        await interview.change(id, { requestId: randomUUID(), revision: current.revision, mode: "CHAT", step: 3,
          answer: { key: "scope", content: "Start with one volunteer shift.", replaces: null } });
        return offlineProvider.generate(request);
      } }, 32000);
      assert.match(result, /discarded/);
      const after = await service.read(id);
      assert.equal(after.profileRevision, before.profileRevision + 1);
      assert.equal(after.sources.at(-1)?.content, "Start with one volunteer shift.");
      const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: id }, orderBy: { createdAt: "desc" } });
      assert.match(JSON.stringify(audit.metadata), /STALE/);
    });

    await context.test("offline revisions preserve confirmation, anchor corrections, and retain superseded wording", async () => {
      let view = await service.read(id);
      await service.analyze(id, view.version, offlineProvider, 32000);
      view = await service.read(id);
      assert.equal(view.model, offlineProvider.model);
      assert.equal(view.escalation, null);
      assert.ok(view.profile.claims[0].sourceIds.every(sourceId => view.sources.some(source => source.id === sourceId)));
      await service.update(id, { kind: "confirm", version: view.version, claim: claimReference(view.profile.claims[0]) });
      view = await service.read(id);
      assert.equal(view.profile.claims[0].status, "CONFIRMED");
      const versions: DiscoverySource[] = [];
      for (const content of ["A coordinator owns the checklist.", "Two shift leads will share maintenance."]) {
        await service.update(id, { kind: "correct", version: view.version, section: "maintenance",
          question: view.profile.followUps.find(item => item.section === "maintenance")?.question ?? sectionQuestions.maintenance, content });
        view = await service.read(id);
        versions.push(view.sources.at(-1)!);
      }
      const original = view.sources.find(source => source.id === versions[0].id)!;
      assert.equal(original.supersededById, versions[1].id);
      assert.equal(original.content, "A coordinator owns the checklist.");
      assert.equal(view.profile.claims.find(claim => claim.section === "maintenance")?.sourceIds[0], versions[1].id);
      await service.update(id, { kind: "help", version: view.version });
      assert.match((await service.read(id)).escalation!, /requested human help/);
    });

    await context.test("consent and verified noncommercial eligibility gate analysis and submission", async () => {
      const submit = async () => {
        const view = await service.read(id);
        return interview.change(id, { requestId: randomUUID(), revision: view.version, mode: "CHAT", step: 5, submit: true });
      };
      await prisma.organization.update({ where: { id: organizationId }, data: { eligibilityStatus: "DEFERRED" } });
      await assert.rejects(service.analyze(id, (await service.read(id)).version, offlineProvider, 32000), /verified noncommercial/);
      await assert.rejects(submit(), /can’t be edited/);
      await prisma.problemSubmission.update({ where: { id }, data: { privacyNoticeAckAt: null } });
      assert.equal((await service.read(id)).sources.length, 0);
      await assert.rejects(submit(), SubmissionUnavailableError);
      assert.equal((await service.read(id)).state, "DRAFT");
    });
  } finally {
    await prisma.auditEvent.deleteMany({ where: { entityId: id } });
    await prisma.problemSubmission.deleteMany({ where: { id } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
    await prisma.$disconnect();
  }
});
