import assert from "node:assert/strict";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { activeAssignmentStatuses } from "../../src/lib/builder";
import { AuthError } from "../../src/server/auth/errors";
import { authUserSelect, projectAuthUser } from "../../src/server/auth/user";
import { ClaimUnavailable, createClaimService } from "../../src/server/routing/claims";
import { claimFixture } from "../fixtures/claims";

loadEnvConfig(process.cwd());

test("confidential opportunity routing, atomic claims, and withdrawal in PostgreSQL", async context => {
  const db = new PrismaClient();
  const fixture = await claimFixture(db);
  const { ids } = fixture;
  const start = Date.now();
  let time = start;
  const windows = {
    missionWindowOpens: new Date(start + 1000),
    partnerWindowOpens: new Date(start + 2000),
    generalWindowOpens: new Date(start + 3000),
  };
  const service = (id: string, allowLocalSandbox = false) => createClaimService(db, async () => {
    const user = await db.user.findUnique({ where: { id }, select: authUserSelect });
    return user && !user.isSuspended ? projectAuthUser(user) : null;
  }, { now: () => new Date(time), allowLocalSandbox });
  const mission = service(ids.mission);
  const partner = service(ids.partner);
  const general = service(ids.general);
  try {
    const first = await fixture.project(windows);
    const second = await fixture.project(windows);

    await context.test("public fields and the exact tier boundaries govern discovery and direct requests", async () => {
      for (const [offset, expected] of [[0, [false, false, false]], [1000, [true, false, false]], [2000, [true, true, false]], [3000, [true, true, true]]] as const) {
        time = start + offset;
        for (const [index, builder] of [mission, partner, general].entries()) {
          const list = await builder.list();
          const detail = await builder.detail(first.opaqueSlug);
          assert.equal(list.projects.some(project => project.slug === first.opaqueSlug), expected[index]);
          assert.equal(detail?.kind === "opportunity", expected[index]);
          assert.doesNotMatch(JSON.stringify({ list, detail }), /PRIVATE_CLAIM_|MISSION_PRIORITY|PARTNER_PRIORITY|GENERAL_ACCESS|WindowOpens|anonymizedAt/);
          if (!expected[index]) await assert.rejects(builder.claim(first.opaqueSlug, first.version, true), ClaimUnavailable);
        }
      }
      await db.priorityEligibility.update({ where: { userId: ids.mission }, data: { revokedAt: new Date(time) } });
      time = start + 1000;
      assert.equal(await mission.detail(first.opaqueSlug), null);
      time = start + 2000;
      assert.equal((await mission.detail(first.opaqueSlug))?.kind, "opportunity");
      await db.priorityEligibility.update({ where: { userId: ids.mission }, data: { revokedAt: null } });
      await db.partnerReferral.updateMany({ where: { userId: ids.partner }, data: { consentRecorded: false } });
      assert.equal(await partner.detail(first.opaqueSlug), null);
      await db.partnerReferral.updateMany({ where: { userId: ids.partner }, data: { consentRecorded: true } });
      time = start + 3000;
    });

    await context.test("role, readiness, application policy, stale version, and local evidence fail closed", async () => {
      const owner = service(ids.owner);
      await assert.rejects(owner.list(), (error: unknown) => error instanceof AuthError && error.status === 403);
      await assert.rejects(owner.claim(first.opaqueSlug, first.version, true), AuthError);
      await assert.rejects(owner.release(first.opaqueSlug, "guessed"), AuthError);
      const staleActor = await db.user.findUniqueOrThrow({ where: { id: ids.owner }, select: authUserSelect });
      const forged = createClaimService(db, async () => ({ ...projectAuthUser(staleActor), roles: ["DEVELOPER"] }));
      await assert.rejects(forged.claim(first.opaqueSlug, first.version, true), AuthError);
      assert.deepEqual((await service(ids.unready).list()).projects, []);
      await assert.rejects(service(ids.unready).claim(first.opaqueSlug, first.version, true), ClaimUnavailable);
      await assert.rejects(general.claim(first.opaqueSlug, first.version + 1, true), ClaimUnavailable);
      await assert.rejects(general.claim(first.opaqueSlug, first.version, false), ClaimUnavailable);
      await db.routingPolicy.update({ where: { projectId: first.id }, data: { requiresApplication: true } });
      assert.equal(await general.detail(first.opaqueSlug), null);
      await assert.rejects(general.claim(first.opaqueSlug, first.version, true), ClaimUnavailable);
      await db.routingPolicy.update({ where: { projectId: first.id }, data: { requiresApplication: false } });
      const seed = await db.user.findUniqueOrThrow({ where: { email: "builder-priority@civicspec.local" } });
      assert.equal(await service(seed.id, true).detail(first.opaqueSlug), null);
      await assert.rejects(service(seed.id, true).claim(first.opaqueSlug, first.version, true), ClaimUnavailable);
      assert.equal(await service(seed.id).detail("CS-001"), null);
      assert.equal((await service(seed.id, true).detail("CS-001"))?.kind, "opportunity");
      const seededRepo = await fixture.project(windows, true);
      assert.equal(await general.detail(seededRepo.opaqueSlug), null);
    });

    await context.test("two builders racing for one project create one pinned claim, one queued grant, and immutable audit events", async () => {
      const results = await Promise.allSettled([mission, partner].map(builder => builder.claim(first.opaqueSlug, first.version, true)));
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.ok(results.some(result => result.status === "rejected" && result.reason instanceof ClaimUnavailable));
      const claim = await db.projectAssignment.findFirstOrThrow({ where: { projectId: first.id }, include: { accessGrant: true } });
      const winner = service(claim.developerId);
      const loser = claim.developerId === ids.mission ? partner : mission;
      assert.equal(claim.matchedTier, claim.developerId === ids.mission ? "MISSION_PRIORITY" : "PARTNER_PRIORITY");
      assert.equal(claim.specificationVersion, 2);
      assert.equal(claim.identityUnlocked, true);
      assert.equal(claim.accessGrant?.status, "PENDING_GRANT");
      assert.equal(claim.accessGrant?.permission, "pull");
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: first.id } })).state, "ASSIGNED");
      assert.equal((await winner.detail(first.opaqueSlug))?.kind, "assignment");
      assert.equal(await loser.detail(first.opaqueSlug), null);
      assert.equal((await winner.list()).projects.length, 0);
      await assert.rejects(loser.release(first.opaqueSlug, claim.id), ClaimUnavailable);
      const events = await db.auditEvent.findMany({ where: { entityId: claim.id } });
      assert.deepEqual(new Set(events.map(event => event.action)), new Set(["PROJECT_CLAIMED", "IDENTITY_DISCLOSED"]));
      assert.doesNotMatch(JSON.stringify(events), /PRIVATE_CLAIM_|MISSION_PRIORITY|PARTNER_PRIORITY|GENERAL_ACCESS/);
      await assert.rejects(db.auditEvent.update({ where: { id: events[0].id }, data: { rationale: "modified" } }), /append-only/);
      await assert.rejects(db.auditEvent.delete({ where: { id: events[0].id } }), /append-only/);

      const releases = await Promise.allSettled([winner.release(first.opaqueSlug, claim.id), winner.release(first.opaqueSlug, claim.id)]);
      assert.equal(releases.filter(result => result.status === "fulfilled").length, 1);
      const after = await db.projectAssignment.findUniqueOrThrow({ where: { id: claim.id }, include: { accessGrant: true } });
      assert.equal(after.status, "WITHDRAWN");
      assert.equal(after.identityUnlocked, false);
      assert.equal(after.accessGrant?.status, "REVOKED");
      assert.equal((await db.routingPolicy.findUniqueOrThrow({ where: { projectId: first.id } })).generalWindowOpens.toISOString(), windows.generalWindowOpens.toISOString());
      const reopened = await loser.detail(first.opaqueSlug);
      assert.equal(reopened?.kind, "opportunity");
      if (reopened?.kind !== "opportunity") throw new Error("Expected a reopened opportunity");
      await loser.claim(first.opaqueSlug, reopened.project.version, true);
      const fresh = await db.projectAssignment.findFirstOrThrow({ where: { projectId: first.id, status: "ACTIVE" } });
      await assert.rejects(winner.release(first.opaqueSlug, claim.id), ClaimUnavailable);
      await loser.release(first.opaqueSlug, fresh.id);
      assert.equal(await db.auditEvent.count({ where: { entityId: claim.id, action: "PROJECT_CLAIM_RELEASED" } }), 1);
    });

    await context.test("one builder cannot race across projects or bypass the slot with another active status", async () => {
      const items = await db.project.findMany({ where: { id: { in: [first.id, second.id] } } });
      const results = await Promise.allSettled(items.map(project => general.claim(project.opaqueSlug, project.version, true)));
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.ok(results.some(result => result.status === "rejected" && result.reason instanceof ClaimUnavailable));
      const row = await db.projectAssignment.findFirstOrThrow({ where: { developerId: ids.general, status: "ACTIVE" } });
      const other = items.find(project => project.id !== row.projectId)!;
      for (const status of activeAssignmentStatuses) {
        await db.projectAssignment.update({ where: { id: row.id }, data: { status } });
        await assert.rejects(general.claim(other.opaqueSlug, other.version, true), ClaimUnavailable);
        await assert.rejects(db.projectAssignment.create({ data: { projectId: other.id, developerId: ids.general, matchedTier: "GENERAL_ACCESS" } }), { code: "P2002" });
        await assert.rejects(db.projectAssignment.create({ data: { projectId: row.projectId, developerId: ids.mission, matchedTier: "MISSION_PRIORITY" } }), { code: "P2002" });
      }
      await general.release(items.find(project => project.id === row.projectId)!.opaqueSlug, row.id);
      assert.equal((await general.list()).assignment, null);
    });

    await context.test("release blocks reassignment while repository access needs revocation", async () => {
      const open = await db.project.findUniqueOrThrow({ where: { id: second.id } });
      await partner.claim(open.opaqueSlug, open.version, true);
      const row = await db.projectAssignment.findFirstOrThrow({ where: { projectId: second.id, status: "ACTIVE" } });
      await db.repositoryAccessGrant.update({ where: { assignmentId: row.id }, data: { status: "ACTIVE_VERIFIED", grantedAt: new Date(time) } });
      await partner.release(open.opaqueSlug, row.id);
      assert.equal((await db.projectAssignment.findUniqueOrThrow({ where: { id: row.id } })).identityUnlocked, false);
      assert.equal((await db.repositoryAccessGrant.findUniqueOrThrow({ where: { assignmentId: row.id } })).status, "PENDING_REVOKE");
      const closed = await db.project.findUniqueOrThrow({ where: { id: second.id } });
      assert.equal(closed.state, "ASSIGNED");
      assert.equal(await mission.detail(open.opaqueSlug), null);
      await assert.rejects(mission.claim(open.opaqueSlug, closed.version, true), ClaimUnavailable);
    });
  } finally {
    await fixture.cleanup();
    await db.$disconnect();
  }
});
