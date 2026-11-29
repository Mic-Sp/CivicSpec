import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { publicationFixture, safeProfile } from "../fixtures/publication";
import { anonymousDto } from "../../src/server/publication/anonymization";
import { readinessKeys } from "../../src/server/publication/validation";
import { createReviewService } from "../../src/server/review/service";
loadEnvConfig(process.cwd());

test("bounded decomposition, anonymization, exact approvals, immutable readiness, and publication in PostgreSQL", async context => {
  const db = new PrismaClient(); const f = await publicationFixture(db); const service = f.service();
  let id = "", sibling = "";
  const publish = async () => service.publish(id, { version: await f.version(id), missionHours: 24, partnerHours: 48, rationale: "Explicit synthetic pilot policy reviewed by the operator." });
  const signoff = async () => service.signoff(id, { version: await f.version(id), checks: Object.fromEntries(readinessKeys.map(key => [key, true])), evidence: Object.fromEntries(readinessKeys.map(key => [key, `Synthetic ${key} evidence; reviewer capacity reserved.`])) });
  try {
    await context.test("role, assignment, self review, eligibility, active templates, and parent-scoped requirement gates", async () => {
      const input = await f.input();
      for (const actor of [f.owner, f.other, f.builder]) {
        await assert.rejects(f.service(actor).read(f.submissionId)); await assert.rejects(f.service(actor).create(f.submissionId, input));
      }
      await assert.rejects(service.create(f.submissionId, { ...input, requirementIds: [randomUUID()] }), /belong/);
      await db.repositoryTemplate.update({ where: { id: f.templateId }, data: { isActive: false } });
      await assert.rejects(service.create(f.submissionId, input), /active template/);
      await db.repositoryTemplate.update({ where: { id: f.templateId }, data: { isActive: true } });
      await db.organization.update({ where: { id: f.organizationId }, data: { eligibilityStatus: "NEEDS_INFO" } });
      await assert.rejects(service.create(f.submissionId, input), /eligibility/);
      await db.organization.update({ where: { id: f.organizationId }, data: { eligibilityStatus: "VERIFIED" } });
      assert.equal(await db.project.count({ where: { submissionId: f.submissionId } }), 0);
      id = await service.create(f.submissionId, input);
      assert.equal(await service.create(f.submissionId, input), id);
      await assert.rejects(service.create(f.submissionId, { ...input, title: "Different content" }), /different content/);
      sibling = await service.create(f.submissionId, await f.input());
      const projects = await db.project.findMany({ where: { submissionId: f.submissionId }, include: { specifications: { include: { requirements: true } } } });
      assert.equal(new Set(projects.map(row => row.opaqueSlug)).size, 2);
      assert.ok(projects.every(row => /^CS-\d{3,}$/.test(row.opaqueSlug) && row.templateId === f.templateId && row.specifications[0].requirements.every(req => f.spec.requirements.some(parent => parent.id === req.derivedFromId))));
      await assert.rejects(createReviewService(db, f.resolve(f.reviewer)).clarify(f.submissionId, { version: (await f.input()).submissionVersion, feedback: "Do not reopen parent scope" }), /child/);
    });
    await context.test("known organization names, owner email, addresses, and obfuscated identifiers cannot be saved", async () => {
      for (const value of ["Cedar Lantern Collective", `publication-${f.owner}@civicspec.local`, "123 Maple Street", "other [at] example [dot] org", "Mara\u200bWillow"]) {
        await assert.rejects(service.saveAnonymous(id, await f.version(id), { ...safeProfile, sanitizedScope: value }), /Identity leak blocked/);
      }
      assert.equal(await db.anonymousProjectProfile.count({ where: { projectId: id } }), 0);
      await service.saveAnonymous(id, await f.version(id), safeProfile);
      const profile = await db.anonymousProjectProfile.findUniqueOrThrow({ where: { projectId: id } });
      assert.ok(!/PRIVATE_|ownerId|anonymizedBy|github|priority|partner/i.test(JSON.stringify(anonymousDto(profile as typeof safeProfile))));
    });
    await context.test("technical approval verifies source semantics and owner confirmation binds the exact child revision", async () => {
      const draft = (await service.read(f.submissionId)).children.find(child => child.id === id)!;
      await assert.rejects(f.service(f.owner).confirm(id, draft.version, draft.specifications[0].id, true), /approved revision/);
      await assert.rejects(service.approve(id, draft.version, "Reviewed", false), /Confirm semantic/);
      await service.approve(id, draft.version, "Reviewed each source and screened the low-risk bounded scope.", true);
      const item = (await service.read(f.submissionId)).children.find(child => child.id === id)!;
      assert.ok(item.specifications[0].requirements.every(req => req.status === "CONFIRMED" && req.sources.every(link => link.verifiedByHuman)));
      await assert.rejects(f.service(f.owner).confirm(id, item.version, randomUUID(), true), /latest technically/);
      await f.service(f.owner).confirm(id, item.version, item.specifications[0].id, true);
      await assert.rejects(service.saveAnonymous(id, await f.version(id), safeProfile), /Revise/);
      assert.equal((await f.service(f.owner).ownerRead(id)).specifications[0].ownerConfirmedAt instanceof Date, true);
      assert.ok(!/priority|partner|routing|repository|github/i.test(JSON.stringify(await f.service(f.owner).ownerRead(id))));
    });
    await context.test("publication fails closed for incomplete checklist and independently verified repository controls", async () => {
      await assert.rejects(publish(), /Publication blocked/);
      await assert.rejects(service.signoff(id, { version: await f.version(id), checks: {}, evidence: {} }), /Every readiness/);
      await assert.rejects(signoff(), /Readiness is blocked/);
      await service.verifyRepository(id, await f.version(id));
      await signoff();
      await db.readinessChecklist.update({ where: { projectId: id }, data: { reviewerCapacityBooked: false } });
      await assert.rejects(publish(), /Publication blocked/);
      await signoff();
    });
    await context.test("publication revalidates privacy, current evidence, eligibility, templates, controls, and stale readiness", async () => {
      await db.anonymousProjectProfile.update({ where: { projectId: id }, data: { sanitizedProblem: "Cedar Lantern Collective" } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.anonymousProjectProfile.update({ where: { projectId: id }, data: { sanitizedProblem: safeProfile.sanitizedProblem } });
      await db.discoverySourceRecord.update({ where: { id: f.sourceId }, data: { isRedacted: true } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.discoverySourceRecord.update({ where: { id: f.sourceId }, data: { isRedacted: false } });
      await db.organization.update({ where: { id: f.organizationId }, data: { eligibilityStatus: "NEEDS_INFO" } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.organization.update({ where: { id: f.organizationId }, data: { eligibilityStatus: "VERIFIED" } });
      await db.organization.update({ where: { id: f.organizationId }, data: { category: "COMMERCIAL_DEFERRED" } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.organization.update({ where: { id: f.organizationId }, data: { category: "COMMUNITY_GROUP" } });
      await db.repositoryTemplate.update({ where: { id: f.templateId }, data: { isActive: false } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.repositoryTemplate.update({ where: { id: f.templateId }, data: { isActive: true } });
      await db.repositoryReference.update({ where: { projectId: id }, data: { gitleaksVerified: false } });
      await assert.rejects(publish(), /Publication blocked/);
      await db.repositoryReference.update({ where: { projectId: id }, data: { gitleaksVerified: true } });
      await signoff();
      await db.user.update({ where: { id: f.reviewer }, data: { isSuspended: true } });
      await assert.rejects(f.service(f.admin).publish(id, { version: await f.version(id), missionHours: 24, partnerHours: 48, rationale: "Capacity must still be available." }), /Publication blocked/);
      await db.user.update({ where: { id: f.reviewer }, data: { isSuspended: false } });
      await signoff(); f.setControlsChanged(true);
      await assert.rejects(publish(), /controls changed/); f.setControlsChanged(false);
      assert.equal(await db.routingPolicy.count({ where: { projectId: id } }), 0);
    });
    await context.test("concurrent publication creates one audit event and strictly sequential routing without changing siblings", async () => {
      const version = await f.version(id);
      const input = { version, missionHours: 24, partnerHours: 48, rationale: "Explicit synthetic pilot policy." };
      const attempts = await Promise.allSettled([service.publish(id, input), service.publish(id, input)]);
      assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
      const project = await db.project.findUniqueOrThrow({ where: { id }, include: { routingPolicy: true, anonymousProfile: true, specifications: true } });
      assert.equal(project.state, "PUBLISHED");
      assert.equal(project.routingPolicy!.missionWindowOpens.getTime(), project.publishedAt!.getTime());
      assert.equal(project.routingPolicy!.partnerWindowOpens.getTime() - project.publishedAt!.getTime(), 24 * 3600000);
      assert.equal(project.routingPolicy!.generalWindowOpens.getTime() - project.routingPolicy!.partnerWindowOpens.getTime(), 48 * 3600000);
      assert.equal(project.anonymousProfile!.publishedAt!.getTime(), project.publishedAt!.getTime());
      assert.equal(project.anonymousProfile!.catalogAvailableAt!.getTime(), project.routingPolicy!.generalWindowOpens.getTime());
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: sibling } })).state, "SPECIFICATION_REVIEW");
      assert.equal(await db.auditEvent.count({ where: { entityId: id, action: "PROJECT_PUBLISHED" } }), 1);
      await assert.rejects(service.revise(id, { ...await f.input(), version: project.version }), /frozen/);
    });
    await context.test("approval, readiness, and publication ledger entries reject SQL mutation and actor erasure", async () => {
      const events = await db.auditEvent.findMany({ where: { entityId: id, action: { in: ["SPECIFICATION_APPROVED", "PROJECT_READINESS_SIGNED_OFF", "PROJECT_PUBLISHED"] } } });
      assert.ok(events.length >= 3);
      for (const event of events) {
        await assert.rejects(db.auditEvent.update({ where: { id: event.id }, data: { rationale: "Tampered" } }), /append-only/);
        await assert.rejects(db.auditEvent.delete({ where: { id: event.id } }), /append-only/);
        await assert.rejects(db.auditEvent.update({ where: { id: event.id }, data: { actorId: null } }), /append-only/);
      }
    });
    await context.test("child revisions retain old approved text and invalidate confirmation and readiness", async () => {
      await service.saveAnonymous(sibling, await f.version(sibling), safeProfile);
      await service.approve(sibling, await f.version(sibling), "Independent sibling scope reviewed.", true);
      const before = (await service.read(f.submissionId)).children.find(child => child.id === sibling)!.specifications[0];
      await f.service(f.owner).confirm(sibling, await f.version(sibling), before.id, true);
      await service.revise(sibling, { ...await f.input(), version: await f.version(sibling), plainLanguageSummary: "A narrower independently reviewed revision." });
      const versions = await db.specification.findMany({ where: { projectId: sibling }, orderBy: { versionNumber: "asc" } });
      assert.equal(versions.length, 2); assert.equal(versions[0].plainLanguageSummary, before.plainLanguageSummary);
      assert.equal(versions[0].ownerConfirmedAt?.getTime(), (await db.specification.findUniqueOrThrow({ where: { id: before.id } })).ownerConfirmedAt?.getTime());
      assert.ok(!versions[0].isActiveApproved && !versions[1].isActiveApproved && !versions[1].ownerConfirmedAt && !versions[1].techApprovedAt);
      assert.equal(await db.readinessChecklist.count({ where: { projectId: sibling } }), 0);
    });
  } finally { await f.cleanup(); await db.$disconnect(); }
});
