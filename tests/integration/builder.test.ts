import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { calibrationExercise } from "../../src/lib/builder";
import { AuthError } from "../../src/server/auth/errors";
import { authUserSelect, projectAuthUser } from "../../src/server/auth/user";
import { BuilderInputError, createBuilderService } from "../../src/server/builder/service";

loadEnvConfig(process.cwd());

const passingSolution = calibrationExercise.starter.replace("2,", "1,");
const deny = (status: number) => (error: unknown) => error instanceof AuthError && error.status === status;

test("Builder readiness and calibration in PostgreSQL", async context => {
  assert.notEqual(process.env.NODE_ENV, "production");
  const db = new PrismaClient();
  const prefix = `builder_${randomUUID()}`;
  const userId = `${prefix}_developer`;
  const otherId = `${prefix}_other`;
  const ownerId = `${prefix}_owner`;
  const handle = `test-${randomUUID().slice(0, 12)}`;
  const service = (id: string, local = true) => createBuilderService(db, async () => {
    const user = await db.user.findUnique({ where: { id }, select: authUserSelect });
    return user && !user.isSuspended ? projectAuthUser(user) : null;
  }, local);
  const seedId = async (local: string) => (await db.user.findUniqueOrThrow({
    where: { email: `${local}@civicspec.local` }, select: { id: true },
  })).id;
  try {
    for (const id of [userId, otherId, ownerId]) await db.user.create({ data: {
      id, email: `${id}@civicspec.local`, displayName: "Synthetic calibration participant",
      roles: { create: { role: id === ownerId ? "PROBLEM_OWNER" : "DEVELOPER" } },
    } });
    const builder = service(userId);

    await context.test("only authenticated developers can read or mutate readiness", async () => {
      for (const [unauthorized, status] of [[service("missing"), 401], [service(ownerId), 403], [service(await seedId("admin")), 403]] as const) {
        await assert.rejects(unauthorized.read(), deny(status));
        await assert.rejects(unauthorized.bindLocalHandle(handle), deny(status));
        await assert.rejects(unauthorized.start(), deny(status));
        await assert.rejects(unauthorized.submit("forged", passingSolution), deny(status));
      }
    });

    await context.test("seed personas see the appropriate readiness without referral or priority attributes", async () => {
      for (const [local, status, ready] of [
        ["builder-priority", "PASSED", true], ["builder-partner", "BYPASSED", true], ["builder-open", "NOT_STARTED", false],
      ] as const) {
        const id = await seedId(local);
        const result = await service(id).read();
        assert.equal(result.github.verified, true);
        assert.equal(result.assignmentAvailable, true);
        assert.equal(result.calibration.status, status);
        assert.equal(result.readyToClaim, ready);
        assert.doesNotMatch(JSON.stringify(result), /priorityEligibility|partnerReferrals|partnerOrgName|cohortLabel|verifiedBy|attestation|Synthetic Workforce Partner|Synthetic Pilot Cohort/);
        assert.equal((await service(id, false).read()).readyToClaim, false);
      }
    });

    await context.test("referral bypass needs consent and recorded verification and still requires a verified handle", async () => {
      const adminId = await seedId("admin");
      const referral = await db.partnerReferral.create({ data: {
        userId, partnerOrgName: "PRIVATE_PARTNER_SENTINEL", cohortLabel: "PRIVATE_COHORT_SENTINEL",
        status: "VERIFIED", verifiedById: adminId, verifiedAt: new Date(),
      } });
      assert.equal((await builder.read()).calibration.status, "NOT_STARTED");
      await db.partnerReferral.update({ where: { id: referral.id }, data: { consentRecorded: true, status: "PENDING" } });
      assert.equal((await builder.read()).calibration.status, "NOT_STARTED");
      await db.partnerReferral.update({ where: { id: referral.id }, data: { status: "VERIFIED", verifiedAt: null } });
      assert.equal((await builder.read()).calibration.status, "NOT_STARTED");
      await db.partnerReferral.update({ where: { id: referral.id }, data: { verifiedAt: new Date() } });
      assert.equal((await builder.read()).calibration.status, "BYPASSED");
      assert.equal((await builder.read()).readyToClaim, false);
      assert.equal((await service(otherId).read()).calibration.status, "NOT_STARTED");
      assert.doesNotMatch(JSON.stringify(await builder.read()), /PRIVATE_/);
      await db.partnerReferral.delete({ where: { id: referral.id } });
    });

    await context.test("binding is local-only, case-insensitive, and cannot replace a verified handle", async () => {
      await assert.rejects(builder.start(), /Verify a GitHub handle/);
      await assert.rejects(service(userId, false).bindLocalHandle(handle), /unavailable/);
      await assert.rejects(builder.bindLocalHandle("not--a-handle"), BuilderInputError);
      await builder.bindLocalHandle(handle.toUpperCase());
      await builder.bindLocalHandle(handle);
      await assert.rejects(service(otherId).bindLocalHandle(handle), /test handle is unavailable/);
      await assert.rejects(builder.bindLocalHandle("another-handle"), /already has a verified/);
      assert.deepEqual((await builder.read()).github, { handle, verified: true, simulated: true });
      assert.equal((await service(userId, false).read()).github.verified, false);
      assert.equal(await db.auditEvent.count({ where: { actorId: userId, action: "LOCAL_GITHUB_HANDLE_BOUND" } }), 1);
    });

    await context.test("concurrent starts and submissions are consistent; failures are retained and retries can pass", async () => {
      await service(otherId).bindLocalHandle(`${handle}-other`);
      await Promise.all([builder.start(), builder.start()]);
      assert.equal(await db.sandboxCalibration.count({ where: { userId } }), 1);
      const pending = await builder.read();
      assert.equal(pending.calibration.status, "IN_PROGRESS");
      assert.equal(pending.readyToClaim, false);
      const token = pending.calibration.attemptToken!;
      await service(otherId).start();
      await assert.rejects(service(otherId).submit(token, passingSolution), /attempt has changed/);
      const results = await Promise.allSettled([
        builder.submit(token, calibrationExercise.starter), builder.submit(token, calibrationExercise.starter),
      ]);
      assert.deepEqual(results.filter(result => result.status === "fulfilled").map(result => result.value), [false]);
      assert.equal(results.filter(result => result.status === "rejected").length, 1);
      const failed = await builder.read();
      assert.equal(failed.calibration.status, "IN_PROGRESS");
      assert.equal(failed.readyToClaim, false);
      assert.match(failed.calibration.lastFailure!, /exactly one/);
      assert.notEqual(failed.calibration.attemptToken, token);
      await assert.rejects(builder.submit(token, passingSolution), /attempt has changed/);
      assert.equal(await builder.submit(failed.calibration.attemptToken, '{"token":"PRIVATE_SECRET_SENTINEL"}'), false);
      const retry = await builder.read();
      assert.match(retry.calibration.lastFailure!, /Remove duplicate fields/);
      assert.equal(await builder.submit(retry.calibration.attemptToken, passingSolution), true);
      assert.equal((await builder.read()).calibration.status, "PASSED");
      assert.equal((await builder.read()).readyToClaim, true);
      assert.equal((await service(userId, false).read()).readyToClaim, false);
      await assert.rejects(builder.submit(retry.calibration.attemptToken, calibrationExercise.starter), /attempt has changed/);
      const history = await db.sandboxCalibration.findMany({ where: { userId }, orderBy: { evaluatedAt: "asc" } });
      assert.deepEqual(history.map(result => [result.passed, result.testsPassed, result.secretsClean]), [
        [false, false, true], [false, false, false], [true, true, true],
      ]);
      assert.equal(history[1].localSolutionDigest, null);
      const events = await db.auditEvent.findMany({ where: { actorId: userId, entityType: "SandboxCalibration" } });
      assert.deepEqual(new Set(events.map(event => event.entityId)), new Set(history.map(result => result.id)));
      assert.equal(events.filter(event => event.action === "SANDBOX_CALIBRATION_PASSED").length, 1);
      assert.doesNotMatch(JSON.stringify({ history, events }), /PRIVATE_SECRET_SENTINEL/);
    });

    await context.test("one active assignment per builder is enforced by PostgreSQL even across projects", async () => {
      const first = await db.project.findUniqueOrThrow({ where: { opaqueSlug: "CS-001" }, select: { id: true, submissionId: true } });
      const second = await db.project.create({
        data: { id: `${prefix}_project`, opaqueSlug: `TEST-${prefix}`, submissionId: first.submissionId, category: "Synthetic", requiredSkills: [] },
      });
      const results = await Promise.allSettled([first.id, second.id].map(projectId => db.projectAssignment.create({
        data: { projectId, developerId: userId, matchedTier: "GENERAL_ACCESS" },
      })));
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(results.filter(result => result.status === "rejected").length, 1);
      assert.equal((await builder.read()).assignmentAvailable, false);
      assert.equal((await builder.read()).readyToClaim, false);
      await db.projectAssignment.updateMany({ where: { developerId: userId }, data: { status: "COMPLETED" } });
      assert.equal((await builder.read()).assignmentAvailable, true);
      assert.equal((await builder.read()).readyToClaim, true);
    });

    await context.test("local evidence cannot satisfy the gate even on a verified non-test identity", async () => {
      await db.developerProfile.update({ where: { userId }, data: { githubUserId: `github-${prefix}` } });
      assert.equal((await builder.read()).readyToClaim, true);
      const live = await service(userId, false).read();
      assert.equal(live.github.verified, true);
      assert.equal(live.calibration.status, "NOT_STARTED");
      assert.equal(live.readyToClaim, false);
      await db.userRole.deleteMany({ where: { userId, role: "DEVELOPER" } });
      await assert.rejects(builder.read(), deny(403));
      await assert.rejects(builder.start(), deny(403));
    });
  } finally {
    await db.projectAssignment.deleteMany({ where: { developerId: userId } });
    await db.project.deleteMany({ where: { id: `${prefix}_project` } });
    await db.auditEvent.deleteMany({ where: { actorId: { in: [userId, otherId, ownerId] } } });
    await db.user.deleteMany({ where: { id: { in: [userId, otherId, ownerId] } } });
    await db.$disconnect();
  }
});
