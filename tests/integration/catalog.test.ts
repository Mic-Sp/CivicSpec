import assert from "node:assert/strict";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { createCatalogService } from "../../src/server/catalog/service";
import { catalogFixture } from "../fixtures/catalog";
loadEnvConfig(process.cwd());

test("public catalog enforces anonymous projections, state, routing release, filters, and fresh reads in PostgreSQL", async context => {
  const db = new PrismaClient({ log: [{ level: "query", emit: "event" }] });
  const queries: string[] = [];
  db.$on("query", event => queries.push(event.query));
  const fixture = await catalogFixture(db);
  const catalog = createCatalogService(db, () => new Date("2026-11-29T00:00:00Z"));
  const q = `Catalogneedle${fixture.token}`;
  try {
    await context.test("published synthetic seed and approved general-release opportunities are visible", async () => {
      assert.equal((await catalog.detail("CS-001"))?.title, "Low-Stock Inventory Helper (synthetic example)");
      const result = await catalog.list({ q });
      assert.deepEqual(result.projects.map(project => project.slug), [fixture.visible.opaqueSlug]);
      const seed = await catalog.detail("CS-001"); assert.ok(seed?.stack.includes("TypeScript"));
    });
    await context.test("every unpublished/closed state, unknown slug, missing profile, and unreviewed profile is indistinguishable", async () => {
      for (const state of ["SPECIFICATION_REVIEW", "STAKEHOLDER_CONFIRMATION", "APPROVED", "ASSIGNED", "IN_PROGRESS", "TECHNICAL_REVIEW", "CHANGES_REQUESTED", "STAKEHOLDER_ACCEPTANCE", "COMPLETED", "REJECTED", "ARCHIVED"] as const) {
        assert.equal(await catalog.detail((await fixture.project(state)).opaqueSlug), null);
      }
      for (const project of [fixture.draft, fixture.cancelled, fixture.unreviewed, fixture.noProfile, fixture.early]) assert.equal(await catalog.detail(project.opaqueSlug), null);
      assert.equal(await catalog.detail("CS-9999999999999999999999999"), null);
    });
    await context.test("keyword, stack, category, and complexity filter only sanitized fields", async () => {
      assert.equal((await catalog.list({ q, stack: "typescript", category: "workflow", complexity: "FOUNDATIONAL" })).projects.length, 1);
      for (const filters of [{ q: "PRIVATE_SUBMISSION" }, { q, stack: "Python" }, { q, complexity: "ADVANCED" }, { q, category: "PRIVATE" }]) assert.equal((await catalog.list(filters)).projects.length, 0);
    });
    await context.test("queries and returned DTOs never touch confidential tables, raw requirements, or template paths", async () => {
      queries.length = 0;
      const payload = JSON.stringify([await catalog.list({ q }), await catalog.detail(fixture.visible.opaqueSlug)]);
      for (const secret of fixture.forbidden) assert.ok(!payload.includes(secret));
      assert.ok(queries.length > 0);
      assert.doesNotMatch(queries.join("\n"), /ProblemSubmission|DiscoverySourceRecord|Organization|RepositoryReference|PriorityEligibility|PartnerReferral|RoutingPolicy|Specification|Requirement|githubTemplateRepo|anonymizedById/);
    });
    await context.test("routing policy changes synchronize the anonymous boundary without exposing windows", async () => {
      const opened = new Date("2026-11-28T00:00:00Z");
      await db.routingPolicy.create({ data: { projectId: fixture.early.id, missionWindowOpens: new Date("2026-11-26T00:00:00Z"), partnerWindowOpens: new Date("2026-11-27T00:00:00Z"), generalWindowOpens: opened } });
      assert.ok(await catalog.detail(fixture.early.opaqueSlug));
      await db.routingPolicy.update({ where: { projectId: fixture.early.id }, data: { generalWindowOpens: fixture.future } });
      assert.equal(await catalog.detail(fixture.early.opaqueSlug), null);
      await db.routingPolicy.delete({ where: { projectId: fixture.early.id } });
      assert.equal(await catalog.detail(fixture.early.opaqueSlug), null);
    });
    await context.test("cancellation or revoked anonymization disappears on the next server read", async () => {
      await db.project.update({ where: { id: fixture.visible.id }, data: { state: "CANCELLED" } });
      assert.equal(await catalog.detail(fixture.visible.opaqueSlug), null);
      await db.project.update({ where: { id: fixture.visible.id }, data: { state: "PUBLISHED" } });
      await db.anonymousProjectProfile.update({ where: { projectId: fixture.visible.id }, data: { anonymizedAt: null } });
      assert.equal((await catalog.list({ q })).projects.length, 0);
    });
  } finally { await fixture.cleanup(); await db.$disconnect(); }
});
