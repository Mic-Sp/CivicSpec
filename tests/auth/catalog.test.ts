import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { catalogFilters, catalogHref, createCatalogService, publicProjectDto, publicProjectSelect, publicVisibility } from "../../src/server/catalog/service";
import { safeProfile } from "../fixtures/publication-data";

const row = { ...safeProfile, project: { opaqueSlug: "CS-002", licenseSpdx: "MIT", hasDefectWindow: false, template: { isActive: true } } };
test("public DTO constructs an allowlist and drops injected private relations and timestamps", () => {
  const dto = publicProjectDto({ ...row, projectId: "PRIVATE_PROJECT", anonymizedById: "PRIVATE_REVIEWER", catalogAvailableAt: new Date(),
    project: { ...row.project, submission: { ownerEmail: "PRIVATE_EMAIL" }, repository: "PRIVATE_REPO", routingPolicy: "PRIVATE_WINDOWS", priorityEligibility: "PRIVATE_TIER" } } as typeof row);
  assert.equal(dto.slug, "CS-002"); assert.equal(dto.starterAvailable, true);
  assert.doesNotMatch(JSON.stringify(dto), /PRIVATE_|projectId|anonymized|catalogAvailable|repository|routing|priority|partner/i);
  assert.deepEqual(Object.keys(dto).sort(), ["slug", "title", "problem", "objective", "scope", "criteria", "impact", "dependencies", "category", "skills", "stack", "complexity", "hoursMin", "hoursMax", "license", "fixedDefectWindow", "starterAvailable"].sort());
  assert.equal(publicProjectDto({ ...row, project: { ...row.project, licenseSpdx: "PRIVATE_CONTACT" } }).license, null);
});
test("public select never loads restricted fields or raw template metadata", () => {
  const select = JSON.stringify(publicProjectSelect);
  assert.doesNotMatch(select, /submission|organization|owner|reviewer|source|requirement|repository|routing|priority|partner|displayName|github|templateVersion/i);
  assert.deepEqual(publicProjectSelect.project.select, { opaqueSlug: true, licenseSpdx: true, hasDefectWindow: true, template: { select: { isActive: true } } });
});
test("filters bound untrusted input, reject repeated values, and keep pagination URLs encoded", () => {
  const filters = catalogFilters({ q: " save & reload ", stack: "TypeScript", complexity: "INTERMEDIATE", page: "2" });
  assert.equal(filters.q, "save & reload");
  assert.equal(catalogHref(filters, 3), "/projects?q=save+%26+reload&stack=TypeScript&complexity=INTERMEDIATE&page=3");
  for (const q of [["a", "b"], "a".repeat(101), "hidden\u0000value"]) assert.ok(catalogFilters({ q }).error);
  assert.equal(catalogFilters({ complexity: "ADMIN", page: "999999" }).page, 1);
  assert.equal(catalogFilters({ complexity: "__proto__" }).complexity, "");
});
test("visibility requires publication, human anonymization, and an elapsed public-release boundary", () => {
  const at = new Date("2026-11-29T00:00:00Z");
  assert.deepEqual(publicVisibility(at), { catalogAvailableAt: { lte: at }, publishedAt: { not: null }, anonymizedAt: { not: null }, project: { state: "PUBLISHED", publishedAt: { not: null }, opaqueSlug: { startsWith: "CS-" } } });
});
test("catalog uses only the anonymous table and bounded public search/pagination", async () => {
  const calls: unknown[] = [];
  const db = { anonymousProjectProfile: { findMany: async (query: unknown) => { calls.push(query); return Array.from({ length: 13 }, () => row); }, findFirst: async () => row } } as unknown as Pick<PrismaClient, "anonymousProjectProfile">;
  const catalog = createCatalogService(db);
  const result = await catalog.list({ q: "tasks", stack: "typescript", category: "Workflow", complexity: "FOUNDATIONAL", page: "2" });
  assert.equal(result.projects.length, 12); assert.equal(result.hasNext, true);
  assert.equal((calls[0] as { skip: number }).skip, 12); assert.equal((calls[0] as { take: number }).take, 13);
  assert.equal((calls[0] as { select: unknown }).select, publicProjectSelect);
  assert.equal((await catalog.detail("CS-002"))?.title, safeProfile.publicTitle);
});
test("malformed slugs are unavailable without issuing a database query", async () => {
  const db = { anonymousProjectProfile: { findFirst: async () => { throw new Error("must not query"); } } } as unknown as Pick<PrismaClient, "anonymousProjectProfile">;
  for (const slug of ["private-owner", "CS-1", "CS-001/../", "CS-" + "1".repeat(40), "cs-001"]) assert.equal(await createCatalogService(db).detail(slug), null);
});
