import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";

export const complexityLabels = { FOUNDATIONAL: "Foundational", INTERMEDIATE: "Intermediate", ADVANCED: "Advanced" } as const;
type Complexity = keyof typeof complexityLabels;
export type CatalogParams = Record<string, string | string[] | undefined>;
export function catalogFilters(params: CatalogParams) {
  const errors: string[] = [];
  function value(key: string, max: number) {
    const input = params[key];
    if (input === undefined) return "";
    if (typeof input !== "string" || input.length > max || /[\p{Cc}\p{Cf}]/u.test(input)) {
      errors.push("Use one short value per filter."); return "";
    }
    return input.trim();
  }
  const q = value("q", 100), stack = value("stack", 80), category = value("category", 80);
  let complexity = value("complexity", 20);
  if (complexity && !Object.hasOwn(complexityLabels, complexity)) { complexity = ""; errors.push("Choose a listed complexity."); }
  const pageInput = value("page", 5);
  const page = /^\d+$/.test(pageInput) && Number(pageInput) >= 1 && Number(pageInput) <= 1000 ? Number(pageInput) : 1;
  return { q, stack, category, complexity: complexity as Complexity | "", page, error: [...new Set(errors)].join(" ") };
}
export type CatalogFilters = ReturnType<typeof catalogFilters>;
export function catalogHref(filters: CatalogFilters, page = filters.page) {
  const query = new URLSearchParams();
  for (const key of ["q", "stack", "category", "complexity"] as const) if (filters[key]) query.set(key, filters[key]);
  if (page > 1) query.set("page", String(page));
  return `/projects${query.size ? `?${query}` : ""}`;
}

// The query starts at the anonymous projection. Related Project fields are an
// explicit allowlist of non-identifying primitives; no broad include is allowed.
export const publicProjectSelect = {
  publicTitle: true, sanitizedProblem: true, sanitizedObjective: true,
  sanitizedScope: true, sanitizedCriteria: true, communityImpact: true,
  dependenciesSummary: true, publicCategory: true, publicSkills: true,
  technicalStack: true, complexity: true, estimatedHoursMin: true, estimatedHoursMax: true,
  project: { select: { opaqueSlug: true, licenseSpdx: true, hasDefectWindow: true,
    template: { select: { isActive: true } } } },
} as const satisfies Prisma.AnonymousProjectProfileSelect;
type PublicRow = Prisma.AnonymousProjectProfileGetPayload<{ select: typeof publicProjectSelect }>;
const licenses = new Set(["MIT", "Apache-2.0", "BSD-3-Clause"]);
export function publicProjectDto(row: PublicRow) {
  return {
    slug: row.project.opaqueSlug, title: row.publicTitle, problem: row.sanitizedProblem,
    objective: row.sanitizedObjective, scope: row.sanitizedScope, criteria: row.sanitizedCriteria,
    impact: row.communityImpact, dependencies: row.dependenciesSummary,
    category: row.publicCategory, skills: [...row.publicSkills], stack: row.technicalStack,
    complexity: row.complexity, hoursMin: row.estimatedHoursMin, hoursMax: row.estimatedHoursMax,
    license: licenses.has(row.project.licenseSpdx) ? row.project.licenseSpdx : null,
    fixedDefectWindow: row.project.hasDefectWindow, starterAvailable: !!row.project.template?.isActive,
  };
}
export type PublicProject = ReturnType<typeof publicProjectDto>;
export function publicVisibility(at: Date): Prisma.AnonymousProjectProfileWhereInput {
  return { catalogAvailableAt: { lte: at }, publishedAt: { not: null }, anonymizedAt: { not: null },
    project: { state: "PUBLISHED", publishedAt: { not: null }, opaqueSlug: { startsWith: "CS-" } } };
}
export function createCatalogService(db: Pick<PrismaClient, "anonymousProjectProfile">, now = () => new Date()) {
  return {
    async list(params: CatalogParams = {}, limit = 12) {
      const filters = catalogFilters(params);
      const size = Math.max(1, Math.min(12, Math.floor(limit)));
      const clauses: Prisma.AnonymousProjectProfileWhereInput[] = [publicVisibility(now())];
      if (filters.q) clauses.push({ OR: ["publicTitle", "sanitizedProblem", "sanitizedObjective", "sanitizedScope", "sanitizedCriteria", "communityImpact", "publicCategory", "technicalStack"].map(field => ({ [field]: { contains: filters.q, mode: "insensitive" } })) });
      if (filters.stack) clauses.push({ technicalStack: { contains: filters.stack, mode: "insensitive" } });
      if (filters.category) clauses.push({ publicCategory: { contains: filters.category, mode: "insensitive" } });
      if (filters.complexity) clauses.push({ complexity: filters.complexity });
      const rows = await db.anonymousProjectProfile.findMany({ where: { AND: clauses }, select: publicProjectSelect,
        orderBy: [{ publishedAt: "desc" }, { projectId: "asc" }], skip: (filters.page - 1) * size, take: size + 1 });
      return { filters, projects: rows.slice(0, size).map(publicProjectDto), hasNext: rows.length > size };
    },
    async detail(slug: string) {
      if (!/^CS-\d{3,}$/.test(slug) || slug.length > 40) return null;
      const row = await db.anonymousProjectProfile.findFirst({ where: { AND: [publicVisibility(now()), { project: { opaqueSlug: slug } }] }, select: publicProjectSelect });
      return row ? publicProjectDto(row) : null;
    },
  };
}
