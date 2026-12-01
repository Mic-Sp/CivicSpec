import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { PrismaClient, RoleType } from "@prisma/client";
import { reviewAlertLabel } from "../../src/lib/workspace-alerts";
import { AuthError } from "../../src/server/auth/errors";
import { changeSchema } from "../../src/server/discovery/interview";
import { createAlertService } from "../../src/server/workspace/alerts";

test("clarification input preserves verbatim responses and rejects malformed or injected data", () => {
  const input = { requestId: randomUUID(), revision: 3, mode: "WIZARD", step: 5, clarification: "  A volunteer follows up.\nExact wording.  ", submit: true };
  assert.equal(changeSchema.parse(input).clarification, input.clarification);
  assert.ok(changeSchema.safeParse({ ...input, responseForm: true }).success);
  assert.ok(changeSchema.safeParse({ ...input, answer: { key: "handoff", content: "The coordinator maintains it.", replaces: "source-1" } }).success);
  for (const changes of [{ clarification: " " }, { clarification: "x".repeat(4001) }, { clarification: "bad\u0000text" }, { ownerId: "other" }, { state: "APPROVED" }, { revision: -1 }, { responseForm: "CHAT" }, { responseForm: false }]) {
    assert.equal(changeSchema.safeParse({ ...input, ...changes }).success, false);
  }
});

test("review alert text distinguishes clarified and escalated requests without including private content", () => {
  assert.equal(reviewAlertLabel(true, true), "Owner clarification received");
  assert.equal(reviewAlertLabel(false, true), "Request needs human review");
  assert.equal(reviewAlertLabel(false, false), "Submitted request awaiting review");
});

test("alerts recheck current roles and suspension rather than trusting stale shell roles", async () => {
  const user = { id: "actor", email: "actor@example.invalid", displayName: "Actor", roles: ["ADMIN" as const] };
  const current = { ...user, isSuspended: false, roles: [] as { role: RoleType }[] };
  const reads: unknown[] = [];
  const tx = { user: { findUnique: async (query: unknown) => { reads.push(query); return current; } } };
  const db = { $transaction: async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  assert.deepEqual(await createAlertService(db, async () => user).read(), { role: null, items: [], total: 0 });
  assert.ok(!/PriorityEligibility|priorityEligibility|partnerReferrals|organization/.test(JSON.stringify(reads)));
  current.isSuspended = true;
  await assert.rejects(createAlertService(db, async () => user).read(), AuthError);
  await assert.rejects(createAlertService(db, async () => null).read(), AuthError);
});

test("a selected builder workspace never loads owner tasks and an ungranted requested role fails closed", async () => {
  const user = { id: "multi-role", email: "multi@example.invalid", displayName: "Synthetic Multi Role", roles: ["PROBLEM_OWNER", "DEVELOPER"] as const };
  const current = { ...user, isSuspended: false, roles: user.roles.map(role => ({ role })), preference: { activeRole: "DEVELOPER" as const } };
  const tx = { user: { findUnique: async () => current }, projectAssignment: { findFirst: async (input: { where: { developerId: string } }) => {
    assert.equal(input.where.developerId, user.id);
    return null;
  } } };
  // There are deliberately no owner table delegates: selecting the builder role must not read them.
  const db = { $transaction: async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const service = createAlertService(db, async () => user);
  assert.deepEqual(await service.read(), { role: "DEVELOPER", items: [], total: 0 });
  assert.deepEqual(await service.read("DEVELOPER"), { role: "DEVELOPER", items: [], total: 0 });
  await assert.rejects(service.read("ADMIN"), (error: unknown) => error instanceof AuthError && error.status === 403);
});
