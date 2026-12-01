import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { AuthError } from "../../src/server/auth/errors";
import { authUserSelect, projectAuthUser } from "../../src/server/auth/user";
import { createDeliveryService } from "../../src/server/github/delivery";
import { createMockDeliveryAdapter, DeliveryError, type DeliveryAdapter } from "../../src/server/github/delivery-adapter";
import { createClaimService } from "../../src/server/routing/claims";
import { createAlertService } from "../../src/server/workspace/alerts";
import { claimFixture } from "../fixtures/claims";

loadEnvConfig(process.cwd());

test("delivery provisioning, SHA-bound evidence, and revocation in PostgreSQL", async context => {
  const db = new PrismaClient();
  const fixture = await claimFixture(db);
  const { ids } = fixture;
  const receipts: string[] = [];
  const deliveryId = () => { const id = randomUUID(); receipts.push(id); return id; };
  const at = Date.now();
  const windows = { missionWindowOpens: new Date(at - 3000), partnerWindowOpens: new Date(at - 2000), generalWindowOpens: new Date(at - 1000) };
  const user = (id: string) => async () => {
    const account = await db.user.findUniqueOrThrow({ where: { id }, select: authUserSelect });
    return projectAuthUser(account);
  };
  let greenSha: string | null = null;
  let wrongFork = false;
  const mock = createMockDeliveryAdapter(pull => ({
    ...pull, forkId: wrongFork ? "synthetic:foreign-fork" : pull.forkId,
    ...(greenSha === pull.headSha ? { ci: { sha: greenSha, status: "PASSED" }, gitleaks: { sha: greenSha, status: "PASSED" } } : {}),
  }));
  const service = (id: string) => createDeliveryService(db, user(id), {
    adapterFor: target => target.repository.id.startsWith("synthetic:") ? mock : null,
  });
  const builder = service(ids.general);
  const claims = createClaimService(db, user(ids.general), { allowLocalSandbox: true });
  try {
    const first = await fixture.project(windows, true);
    await claims.claim(first.opaqueSlug, first.version, true);
    const assignment = await db.projectAssignment.findFirstOrThrow({ where: { projectId: first.id } });
    const project = () => db.project.findUniqueOrThrow({ where: { id: first.id } });
    const pull = () => db.pullRequestReference.findUniqueOrThrow({ where: { assignmentId: assignment.id } });

    await context.test("only the assigned developer can provision and register the correct fork", async () => {
      await assert.rejects(service(ids.owner).read(), AuthError);
      await assert.rejects(service(ids.partner).provision(assignment.id), DeliveryError);
      await assert.rejects(builder.sync(assignment.id, 1), /Verify the private fork/);
      assert.deepEqual(await Promise.all([builder.provision(assignment.id), builder.provision(assignment.id)]), ["READY", "READY"]);
      assert.equal((await project()).state, "IN_PROGRESS");
      const grant = await db.repositoryAccessGrant.findUniqueOrThrow({ where: { assignmentId: assignment.id } });
      assert.equal(grant.permission, "pull");
      assert.equal(grant.status, "ACTIVE_VERIFIED");
      assert.equal(grant.forkRepoId, `synthetic:fork:${assignment.id}`);
      assert.equal(await db.auditEvent.count({ where: { entityId: assignment.id, action: "DELIVERY_REPOSITORY_VERIFIED" } }), 1);
      wrongFork = true;
      await assert.rejects(builder.sync(assignment.id, 1), /assigned private fork/);
      wrongFork = false;
      await builder.sync(assignment.id, 1);
      assert.equal((await builder.read())?.pull?.canSubmit, true);
      assert.doesNotMatch(JSON.stringify(await builder.read()), /PRIVATE_CLAIM|MISSION_PRIORITY|githubRepoId|partnerOrgName/);
    });

    await context.test("submission records the exact SHA and a distinct specification version once", async () => {
      const initial = await pull();
      assert.equal(await builder.submit(assignment.id, "9".repeat(40)), false);
      assert.deepEqual(await Promise.all([builder.submit(assignment.id, initial.headSha), builder.submit(assignment.id, initial.headSha)]), [true, true]);
      assert.equal((await project()).state, "TECHNICAL_REVIEW");
      assert.equal((await pull()).submittedHeadSha, initial.headSha);
      const audit = await db.auditEvent.findMany({ where: { entityId: assignment.id, action: "DELIVERABLE_SUBMITTED" } });
      assert.deepEqual(audit.map(event => event.metadata), [{ headSha: initial.headSha, specificationVersion: 2 }]);
    });

    await context.test("new commits invalidate prior checks and approvals atomically with webhook deduplication", async () => {
      const current = await pull();
      const review = await db.review.create({ data: {
        projectId: first.id, reviewerId: ids.owner, specVersion: 2, deliveredSha: current.headSha, decision: "APPROVED", rationale: "Synthetic test",
      } });
      const acceptance = await db.acceptanceRecord.create({ data: {
        projectId: first.id, acceptedById: ids.owner, specVersion: 2, deliveredSha: current.headSha,
      } });
      await db.project.update({ where: { id: first.id }, data: { state: "STAKEHOLDER_ACCEPTANCE" } });
      const newHead = "b".repeat(40);
      const repository = await db.repositoryReference.findUniqueOrThrow({ where: { projectId: first.id } });
      const id = deliveryId();
      const signal = {
        kind: "pull", repositoryId: repository.githubRepoId, pullId: current.githubPrId, number: 1,
        observation: { headSha: newHead, state: "OPEN", draft: false }, updatedAt: new Date(at + 2000),
      } as const;
      await Promise.all([builder.webhook(id, "pull_request", signal), builder.webhook(id, "pull_request", signal)]);
      const pending = await pull();
      assert.equal(pending.headSha, newHead);
      assert.equal(pending.verifiedHeadSha, null);
      assert.equal(pending.submittedHeadSha, null);
      assert.equal(pending.gitleaksStatus, "PENDING");
      assert.equal(pending.ciStatus, "PENDING");
      assert.equal((await project()).state, "IN_PROGRESS");
      assert.equal((await db.review.findUniqueOrThrow({ where: { id: review.id } })).isInvalidated, true);
      assert.equal((await db.acceptanceRecord.findUniqueOrThrow({ where: { id: acceptance.id } })).isInvalidated, true);
      assert.equal(await db.processedWebhookEvent.count({ where: { deliveryId: id } }), 1);
      assert.equal(await db.auditEvent.count({ where: { entityId: assignment.id, action: "DELIVERY_VERIFICATION_INVALIDATED" } }), 1);
      await builder.webhook(deliveryId(), "pull_request", {
        ...signal, observation: { ...signal.observation, headSha: current.headSha }, updatedAt: new Date(at + 1000),
      });
      assert.equal((await pull()).headSha, newHead);
      assert.equal(await builder.submit(assignment.id, newHead), false);
      greenSha = newHead;
      await builder.webhook(deliveryId(), "check_run", { kind: "check", repositoryId: repository.githubRepoId, headSha: newHead });
      assert.equal((await pull()).verifiedHeadSha, newHead);
      assert.equal(await builder.submit(assignment.id, current.headSha), false);
      assert.equal(await builder.submit(assignment.id, newHead), true);
      await claims.release(first.opaqueSlug, assignment.id);
      assert.equal((await project()).state, "PUBLISHED");
      assert.equal(await builder.read(), null);
    });

    await context.test("failed Gitleaks or CI and missing configuration cannot advance delivery", async () => {
      for (const [number, check] of [[2, "gitleaks"], [3, "ci"]] as const) {
        const target = await fixture.project(windows, true);
        await claims.claim(target.opaqueSlug, target.version, true);
        const active = await db.projectAssignment.findFirstOrThrow({ where: { projectId: target.id } });
        await builder.provision(active.id);
        await builder.sync(active.id, number);
        const data = await builder.read();
        assert.equal(data?.pull?.[check], "FAILED");
        assert.equal(data?.pull?.canSubmit, false);
        assert.equal(await builder.submit(active.id, data?.pull?.headSha), false);
        await claims.release(target.opaqueSlug, active.id);
      }
      const real = await fixture.project(windows);
      await claims.claim(real.opaqueSlug, real.version, true);
      const active = await db.projectAssignment.findFirstOrThrow({ where: { projectId: real.id } });
      assert.equal((await builder.read())?.setupAvailable, false);
      await assert.rejects(builder.provision(active.id), DeliveryError);
      await claims.release(real.opaqueSlug, active.id);
    });

    await context.test("live invitation ownership is recorded before release and separately authorized access survives", async () => {
      let external: "NONE" | "INVITED" | "READ" = "NONE";
      let revoked = 0;
      let failRevoke = false;
      const live: DeliveryAdapter = {
        kind: "github", access: async () => external,
        invite: async () => { external = "INVITED"; return true; },
        provision: async target => ({ id: "55", owner: target.identity.handle, name: "fixture" }),
        revoke: async () => { if (failRevoke) throw new Error("Synthetic outage"); external = "NONE"; revoked++; },
        readPull: mock.readPull,
      };
      const managed = createDeliveryService(db, user(ids.general), { adapterFor: () => live });
      const target = await fixture.project(windows);
      await db.repositoryReference.update({ where: { projectId: target.id }, data: { verificationEvidence: { workflowSha: "a".repeat(40) } } });
      await claims.claim(target.opaqueSlug, target.version, true);
      const assignment = await db.projectAssignment.findFirstOrThrow({ where: { projectId: target.id } });
      assert.equal(await managed.provision(assignment.id), "INVITED");
      assert.equal((await db.repositoryAccessGrant.findUniqueOrThrow({ where: { assignmentId: assignment.id } })).managedRead, true);
      external = "READ";
      assert.equal(await managed.provision(assignment.id), "READY");
      await claims.release(target.opaqueSlug, assignment.id);
      failRevoke = true;
      assert.equal(await managed.reconcileRelease(assignment.id), false);
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: target.id } })).state, "IN_PROGRESS");
      const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@civicspec.local" }, select: { id: true } });
      const adminAlerts = createAlertService(db, user(admin.id));
      const title = `Repository access cleanup for ${target.opaqueSlug}`;
      assert.ok((await adminAlerts.read("ADMIN")).items.some(alert => alert.title === title));
      assert.ok(!(await adminAlerts.read("REVIEWER")).items.some(alert => alert.title === title));
      failRevoke = false;
      assert.equal(await managed.reconcileRelease(assignment.id), true);
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: target.id } })).state, "PUBLISHED");
      assert.ok(!(await adminAlerts.read("ADMIN")).items.some(alert => alert.title === title));
      assert.equal(revoked, 1);

      const independent = await fixture.project(windows);
      await db.repositoryReference.update({ where: { projectId: independent.id }, data: { verificationEvidence: { workflowSha: "a".repeat(40) } } });
      await claims.claim(independent.opaqueSlug, independent.version, true);
      const claim = await db.projectAssignment.findFirstOrThrow({ where: { projectId: independent.id } });
      external = "READ";
      assert.equal(await managed.provision(claim.id), "READY");
      await claims.release(independent.opaqueSlug, claim.id);
      assert.equal(await managed.reconcileRelease(claim.id), true);
      assert.equal(revoked, 1);
      assert.equal(external, "READ");
    });
  } finally {
    await db.processedWebhookEvent.deleteMany({ where: { deliveryId: { in: receipts } } });
    await fixture.cleanup();
    await db.$disconnect();
  }
});
