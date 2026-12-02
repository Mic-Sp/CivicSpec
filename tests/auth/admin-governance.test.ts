import assert from "node:assert/strict";
import { test } from "node:test";
import { auditProjection } from "../../src/server/admin/audit";
import { checkRoleChange, parseAuditFilters, referralChange, requireAdminActor, roleChange } from "../../src/server/admin/policy";
import { AuthError } from "../../src/server/auth/errors";
import type { AuthUser } from "../../src/server/auth/user";

const admin: AuthUser = { id: "admin", roles: ["ADMIN"], email: "admin@example.test", displayName: "Admin" };

test("governance requires ADMIN and rejects removing one's own administrator role", () => {
  assert.equal(requireAdminActor(admin), admin);
  assert.throws(() => requireAdminActor(null), (error: unknown) => error instanceof AuthError && error.status === 401);
  for (const role of ["PROBLEM_OWNER", "REVIEWER", "DEVELOPER"] as const) {
    assert.throws(() => requireAdminActor({ ...admin, roles: [role] }), (error: unknown) => error instanceof AuthError && error.status === 403);
  }
  assert.throws(() => checkRoleChange(admin.id, admin.id, "ADMIN", false), /your own/);
  assert.doesNotThrow(() => checkRoleChange(admin.id, "another-admin", "ADMIN", false));
  assert.doesNotThrow(() => checkRoleChange(admin.id, admin.id, "REVIEWER", false));
  assert.equal(roleChange.safeParse({ role: "SUPERADMIN", grant: true }).success, false);
  assert.equal(roleChange.safeParse({ role: "ADMIN", grant: "false" }).success, false);
});

test("partner verification requires consent and only accepts bounded governance fields", () => {
  const referral = { revision: "new", partner: "Synthetic partner", cohort: "", status: "VERIFIED", consent: false };
  assert.equal(referralChange.safeParse(referral).success, false);
  assert.equal(referralChange.safeParse({ ...referral, consent: true }).success, true);
  assert.equal(referralChange.safeParse({ ...referral, status: "PENDING" }).success, true);
  assert.equal(referralChange.safeParse({ ...referral, partner: " ", consent: true }).success, false);
  assert.equal(referralChange.safeParse({ ...referral, consent: true, criminalHistory: "unexpected" }).success, false);
});

test("audit filters use inclusive UTC dates and reject ambiguous or invalid values", () => {
  const valid = parseAuditFilters({ action: "IDENTITY_DISCLOSED", actor: " admin@example.test ", entity: "CS-001", from: "2028-02-29", to: "2028-02-29", page: "2" });
  assert.equal(valid.start?.toISOString(), "2028-02-29T00:00:00.000Z");
  assert.equal(valid.endExclusive?.toISOString(), "2028-03-01T00:00:00.000Z");
  assert.equal(valid.values?.actor, "admin@example.test");
  assert.equal(valid.page, 2);
  for (const query of [{ action: ["PROJECT_CLAIMED", "IDENTITY_DISCLOSED"] }, { from: "2026-02-29" },
    { from: "2026-12-01", to: "2026-11-30" }, { entity: "x/%" }, { actor: "name\u0000" }]) {
    assert.ok(parseAuditFilters(query).error);
  }
});

test("audit projection allowlists decision fields and excludes raw confidential metadata and feedback", () => {
  const row = {
    id: "audit", action: "PARTNER_REFERRAL_CHANGED", actorId: "admin", entityType: "PartnerReferral", entityId: "referral",
    createdAt: new Date(), rationale: "Administrator recorded a partner referral decision.",
    metadata: { previousStatus: "PENDING", status: "VERIFIED", consent: true, cohort: "redacted-cohort" },
  };
  const projected = auditProjection(row, "Admin");
  assert.equal(projected.status, "VERIFIED");
  assert.equal(projected.previousStatus, "PENDING");
  assert.doesNotMatch(JSON.stringify(projected), /redacted-cohort|metadata|consent/);
  const privateEvent = { ...row, action: "INTAKE_CLARIFICATION_REQUESTED", rationale: "Private stakeholder feedback" };
  assert.equal(auditProjection(privateEvent, undefined).rationale, null);
});
