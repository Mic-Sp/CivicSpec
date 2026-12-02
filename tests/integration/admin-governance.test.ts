import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient, type RoleType } from "@prisma/client";
import { readAudit, readOversight, readReports } from "../../src/server/admin/audit";
import { submitSafetyReport } from "../../src/server/admin/report";
import { createAdminService } from "../../src/server/admin/service";
import { AuthError } from "../../src/server/auth/errors";
import type { AuthUser } from "../../src/server/auth/user";
import { readAssignedContext } from "../../src/server/builder/assigned-context";
import { createDeliveryService } from "../../src/server/github/delivery";
import { createMockDeliveryAdapter } from "../../src/server/github/delivery-adapter";
import { createClaimService } from "../../src/server/routing/claims";
import { claimFixture } from "../fixtures/claims";

const day = 86_400_000;
const user = (id: string, roles: RoleType[]): AuthUser => ({ id, email: `${id}@civicspec.local`, roles, displayName: "Synthetic participant" });
const forbidden = (error: unknown) => error instanceof AuthError && error.status === 403;
const createUser = (db: PrismaClient, actor: AuthUser) => db.user.create({ data: {
  id: actor.id, email: actor.email, displayName: actor.displayName, roles: { create: actor.roles.map(role => ({ role })) },
} });

test("admin authorization, private cohort changes, immutable audit filters, and remediation in PostgreSQL", async context => {
  const db = new PrismaClient();
  const admin = user(randomUUID(), ["ADMIN"]);
  const alternate = user(randomUUID(), ["ADMIN"]);
  const reviewer = user(randomUUID(), ["REVIEWER"]);
  const ids = [admin.id, alternate.id, reviewer.id];
  const adminService = createAdminService(db, async () => admin);
  const alternateService = createAdminService(db, async () => alternate);
  const fixture = await claimFixture(db);
  const builder = user(fixture.ids.general, ["DEVELOPER"]);
  let referralId = "";
  let reportId = "";
  try {
    await Promise.all([admin, alternate, reviewer].map(actor => createUser(db, actor)));
    await context.test("reviewer, builder, owner, anonymous, and revoked administrators cannot access governance", async () => {
      for (const actor of [reviewer, builder, user(fixture.ids.owner, ["PROBLEM_OWNER"]), null]) {
        const denied = createAdminService(db, async () => actor);
        const status = actor ? 403 : 401;
        for (const operation of [() => denied.listUsers("", 1), () => denied.getUser(builder.id),
          () => denied.setRole(builder.id, { grant: true, role: "ADMIN" }), () => readAudit(denied, {}), () => readOversight(denied)]) {
          await assert.rejects(operation, (error: unknown) => error instanceof AuthError && error.status === status);
        }
      }
      await assert.rejects(adminService.setRole(admin.id, { grant: false, role: "ADMIN" }), /your own Administrator role/);
      await adminService.setRole(alternate.id, { grant: false, role: "ADMIN" });
      await assert.rejects(alternateService.listUsers("", 1), forbidden);
      await assert.rejects(alternateService.setRole(builder.id, { grant: true, role: "ADMIN" }), forbidden);
      await adminService.setRole(alternate.id, { grant: true, role: "ADMIN" });
      const changes = await Promise.all([
        adminService.setRole(builder.id, { grant: true, role: "REVIEWER" }),
        alternateService.setRole(builder.id, { grant: true, role: "REVIEWER" }),
      ]);
      assert.equal(changes.filter(change => change.changed).length, 1);
      const roles = (await adminService.getUser(builder.id))?.roles.map(({ role }) => role);
      assert.deepEqual(roles, ["DEVELOPER", "REVIEWER"]);
      await adminService.setRole(builder.id, { grant: false, role: "REVIEWER" });
    });

    await context.test("cohort writes check consent, reject stale edits, and atomically audit decisions", async () => {
      await adminService.setPriority(builder.id, { revision: "new", status: "VERIFIED" });
      const initial = (await adminService.getUser(builder.id))?.priorityEligibility;
      assert.ok(initial?.verifiedAt);
      await assert.rejects(adminService.setPriority(builder.id, { revision: "new", status: "REJECTED" }), /record changed/);
      await adminService.setPriority(builder.id, { revision: String(initial.updatedAt.getTime()), status: "REJECTED" });
      assert.ok((await adminService.getUser(builder.id))?.priorityEligibility?.revokedAt);

      const input = { revision: "new", partner: "PRIVATE_TEST_PARTNER", cohort: "PRIVATE_TEST_COHORT", status: "VERIFIED", consent: false };
      await assert.rejects(adminService.setReferral(builder.id, input), /consent/);
      assert.equal(await db.partnerReferral.count({ where: { userId: builder.id } }), 0);
      await adminService.setReferral(builder.id, { ...input, consent: true });
      const saved = (await adminService.getUser(builder.id))?.partnerReferrals[0];
      assert.ok(saved?.verifiedAt);
      referralId = saved.id;
      await adminService.setReferral(builder.id, { ...input, id: saved.id, revision: String(saved.updatedAt.getTime()), status: "REJECTED" });
      const audit = await readAudit(adminService, { entity: referralId, actor: admin.email, action: "PARTNER_REFERRAL_CHANGED" });
      assert.deepEqual(new Set(audit.events.map(event => event.status)), new Set(["REJECTED", "VERIFIED"]));
      assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_TEST_PARTNER|PRIVATE_TEST_COHORT|consentRecorded/);
      const accountList = await adminService.listUsers(builder.email, 1);
      assert.equal(accountList.users.length, 1);
      assert.doesNotMatch(JSON.stringify(accountList), /passwordHash|priorityEligibility|partnerReferrals/);
    });

    await context.test("audit rows survive updates, deletes, truncation attempts, and actor removal", async () => {
      const id = randomUUID();
      const original = await db.auditEvent.create({ data: {
        id, actorId: alternate.id, entityType: "User", entityId: builder.id, action: "GOVERNANCE_AUDIT_TEST",
        createdAt: new Date("2026-12-01T23:59:59.999Z"),
      } });
      await assert.rejects(db.auditEvent.update({ where: { id }, data: { rationale: "tampered" } }), /append-only/);
      await assert.rejects(db.auditEvent.delete({ where: { id } }), /append-only/);
      await assert.rejects(db.$executeRaw`TRUNCATE TABLE "AuditEvent"`, /cannot be truncated/);
      await db.user.delete({ where: { id: alternate.id } });
      assert.deepEqual(await db.auditEvent.findUnique({ where: { id } }), original);
      const filters = { action: original.action, actor: alternate.id, entity: builder.id, from: "2026-12-01", to: "2026-12-01" };
      assert.deepEqual((await readAudit(adminService, filters)).events.map(event => event.id), [id]);
      assert.equal((await readAudit(adminService, { ...filters, from: "2026-12-02", to: "2026-12-02" })).events.length, 0);
    });

    await context.test("confirmed context and repo cleanup close safely when an active builder loses the role", async () => {
      const at = new Date();
      const project = await fixture.project({
        missionWindowOpens: new Date(at.getTime() - 3 * day), partnerWindowOpens: new Date(at.getTime() - 2 * day),
        generalWindowOpens: new Date(at.getTime() - day),
      });
      const scope = await db.specification.findFirstOrThrow({ where: { projectId: project.id } });
      const linked = await db.discoverySourceRecord.findFirstOrThrow({ where: { submissionId: project.submissionId } });
      const secret = await db.discoverySourceRecord.create({ data: {
        submissionId: project.submissionId, sequenceNumber: 2, inputMode: "WIZARD", authorRole: "STAKEHOLDER",
        content: "UNRELATED_SECRET",
      } });
      const redacted = await db.discoverySourceRecord.create({ data: {
        submissionId: project.submissionId, sequenceNumber: 3, inputMode: "WIZARD", authorRole: "STAKEHOLDER",
        content: "REDACTED_SECRET", isRedacted: true,
      } });
      await db.requirement.create({ data: { specificationId: scope.id, code: "REQ-01", statement: "Test approved context.",
        sources: { create: [
          { sourceRecordId: linked.id, verifiedByHuman: true }, { sourceRecordId: secret.id, verifiedByHuman: false },
          { sourceRecordId: redacted.id, verifiedByHuman: true },
        ] } } });
      const claims = createClaimService(db, async () => builder);
      assert.equal(await readAssignedContext(db, builder), null);
      await claims.claim(project.opaqueSlug, project.version, true);
      const context = await readAssignedContext(db, builder);
      assert.equal(context?.scope.versionNumber, 2);
      assert.equal(context?.sources[0].content, "PRIVATE_CLAIM_TRANSCRIPT");
      assert.doesNotMatch(JSON.stringify(context), /UNRELATED_SECRET|REDACTED_SECRET|partnerOrgName|priorityEligibility/);
      assert.equal(await readAssignedContext(db, user(fixture.ids.partner, ["DEVELOPER"])), null);
      const assignment = await db.projectAssignment.findFirstOrThrow({ where: { projectId: project.id } });
      await db.repositoryAccessGrant.update({ where: { assignmentId: assignment.id }, data: { status: "ACTIVE_VERIFIED", grantedAt: at, managedRead: true } });
      const result = await adminService.setRole(builder.id, { grant: false, role: "DEVELOPER" });
      assert.deepEqual(result.released, [assignment.id]);
      assert.equal(await readAssignedContext(db, builder), null);
      const denied = createDeliveryService(db, async () => reviewer, { adapterFor: () => null });
      await assert.rejects(denied.reconcileRelease(assignment.id, "admin"), forbidden);
      const cleanup = createDeliveryService(db, async () => admin, { adapterFor: () => null });
      assert.equal(await cleanup.reconcileRelease(assignment.id, "admin"), false);
      assert.ok((await readOversight(adminService)).alerts.some(grant => grant.assignmentId === assignment.id && grant.status === "FAILED_RECONCILIATION"));
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).state, "ASSIGNED");
      const actions = (await readAudit(adminService, { entity: project.opaqueSlug })).events.map(event => event.action);
      for (const action of ["IDENTITY_DISCLOSED", "IDENTITY_ACCESS_REVOKED", "DELIVERY_REVOKE_REQUIRES_RECONCILIATION"]) assert.ok(actions.includes(action));
      const available = createDeliveryService(db, async () => admin, { adapterFor: () => createMockDeliveryAdapter() });
      assert.equal(await available.reconcileRelease(assignment.id, "admin"), true);
      assert.ok(!(await readOversight(adminService)).alerts.some(grant => grant.assignmentId === assignment.id));
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).state, "PUBLISHED");
    });

    await context.test("only recent voluntary withdrawals flag an account for human review", async () => {
      const actorId = fixture.ids.partner;
      const at = new Date();
      await db.auditEvent.createMany({ data: [
        ...[1, 2, 31].map(days => ({ action: "PROJECT_CLAIM_RELEASED", createdAt: new Date(at.getTime() - days * day) })),
        { action: "PROJECT_CLAIM_RELEASED_BY_ADMIN", createdAt: at },
      ].map(event => ({ ...event, actorId, entityType: "ProjectAssignment", entityId: randomUUID() })) });
      assert.ok(!(await readOversight(adminService, at)).flags.some(flag => flag.actorId === actorId));
      await db.auditEvent.create({ data: { actorId, action: "PROJECT_CLAIM_RELEASED", entityType: "ProjectAssignment", entityId: randomUUID(), createdAt: at } });
      assert.deepEqual((await readOversight(adminService, at)).flags.find(flag => flag.actorId === actorId), { actorId, count: 3 });
      assert.equal(await db.userRole.count({ where: { userId: actorId, role: "DEVELOPER" } }), 1);
    });

    await context.test("safety reports and their dispositions stay private", async () => {
      reportId = await submitSafetyReport(db, reviewer, { category: "UNSAFE_WORK", details: "PRIVATE_SAFETY_REPORT" });
      await assert.rejects(readReports(createAdminService(db, async () => reviewer), 1, ""), forbidden);
      await adminService.setReportStatus(reportId, "IN_REVIEW");
      assert.equal((await readReports(adminService, 1, "IN_REVIEW")).reports.find(report => report.id === reportId)?.details, "PRIVATE_SAFETY_REPORT");
      const audit = await readAudit(adminService, { entity: reportId });
      assert.equal(audit.events.length, 2);
      assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_SAFETY_REPORT/);
    });
  } finally {
    if (reportId) await db.safetyReport.delete({ where: { id: reportId } });
    await fixture.cleanup();
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
