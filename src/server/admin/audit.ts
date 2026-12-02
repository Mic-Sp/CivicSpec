import "server-only";

import { RoleType, SafetyReportStatus, VerificationStatus, type Prisma } from "@prisma/client";
import { GovernanceError, parseAuditFilters, type AdminParams } from "./policy";
import type { AdminService } from "./service";

const pageSize = 25;
const auditRow = {
  id: true, action: true, actorId: true, entityType: true, entityId: true, createdAt: true, metadata: true,
} as const satisfies Prisma.AuditEventSelect;
type AuditRow = Prisma.AuditEventGetPayload<{ select: typeof auditRow }>;

const eventReasons = new Map([
  ["PLATFORM_ROLE_GRANTED", "An administrator granted platform access."],
  ["PLATFORM_ROLE_REVOKED", "An administrator revoked platform access."],
  ["PRIORITY_ELIGIBILITY_CHANGED", "An administrator recorded a priority eligibility decision."],
  ["PARTNER_REFERRAL_CHANGED", "An administrator recorded a partner referral decision."],
  ["SAFETY_REPORT_RECEIVED", "A participant filed a private safety report."],
  ["SAFETY_REPORT_STATUS_CHANGED", "An administrator updated the report status."],
  ["PROJECT_PUBLISHED", "The project passed readiness review and entered sequential routing."],
  ["SPECIFICATION_APPROVED", "A reviewer approved the specification."],
  ["OWNER_ELIGIBILITY_ATTESTED", "An owner submitted an eligibility attestation."],
  ["PARTICIPATION_TERMS_ACCEPTED", "A participant accepted the voluntary pilot terms."],
]);

export function auditProjection(row: AuditRow, actorName: string | undefined) {
  const source = row.metadata;
  const metadata = source && typeof source === "object" && !Array.isArray(source) ? source : {};
  const { role, status, previousStatus } = metadata;
  const statusValues = row.action === "SAFETY_REPORT_STATUS_CHANGED" ? SafetyReportStatus : VerificationStatus;
  const statusChange = ["PRIORITY_ELIGIBILITY_CHANGED", "PARTNER_REFERRAL_CHANGED", "SAFETY_REPORT_STATUS_CHANGED"].includes(row.action);
  return {
    id: row.id, action: row.action, actorId: row.actorId, actorName, createdAt: row.createdAt,
    entityType: row.entityType, entityId: row.entityId,
    rationale: eventReasons.get(row.action) ?? null,
    role: row.action.startsWith("PLATFORM_ROLE_") && typeof role === "string" && Object.hasOwn(RoleType, role) ? role as RoleType : null,
    status: statusChange && typeof status === "string" && Object.hasOwn(statusValues, status) ? status : null,
    previousStatus: statusChange && typeof previousStatus === "string" && Object.hasOwn(statusValues, previousStatus) ? previousStatus : null,
  };
}

async function entityFilter(tx: Prisma.TransactionClient, entity: string): Promise<Prisma.AuditEventWhereInput> {
  const project = await tx.project.findFirst({
    where: { OR: [{ id: entity }, { opaqueSlug: { equals: entity, mode: "insensitive" } }] },
    select: {
      id: true, assignments: { select: { id: true } }, contributions: { select: { id: true } },
    },
  });
  if (!project) return { OR: [{ entityId: entity }, { metadata: { path: ["projectId"], equals: entity } }] };
  return { OR: [
    { entityId: project.id, entityType: "Project" },
    { entityId: { in: project.assignments.map(row => row.id) }, entityType: "ProjectAssignment" },
    { entityId: { in: project.contributions.map(row => row.id) }, entityType: "ContributionRecord" },
    { metadata: { path: ["projectId"], equals: project.id } },
  ] };
}

export async function readAudit(admin: AdminService, params: AdminParams) {
  return admin.read(async tx => {
    const filters = parseAuditFilters(params);
    const types = await tx.auditEvent.groupBy({ by: ["action"], orderBy: { action: "asc" } });
    const actions = types.map(({ action }) => action);
    if (!filters.values) return { error: filters.error, actions, events: [], values: null, page: 1, hasNext: false };
    const { action, actor, entity } = filters.values;
    const where: Prisma.AuditEventWhereInput = {
      action: action || undefined,
      createdAt: { gte: filters.start ?? undefined, lt: filters.endExclusive ?? undefined },
      ...(entity ? await entityFilter(tx, entity) : {}),
    };
    if (actor) {
      const actors = await tx.user.findMany({
        where: { email: { equals: actor, mode: "insensitive" } }, select: { id: true },
      });
      where.actorId = { in: [actor, ...actors.map(row => row.id)] };
    }
    const rows = await tx.auditEvent.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: auditRow,
      skip: (filters.page - 1) * pageSize, take: pageSize + 1,
    });
    const events = rows.slice(0, pageSize);
    const users = await tx.user.findMany({
      where: { id: { in: events.flatMap(event => event.actorId ? [event.actorId] : []) } }, select: { id: true, displayName: true },
    });
    const names = new Map(users.map(user => [user.id, user.displayName]));
    return {
      error: null, actions, values: filters.values, page: filters.page, hasNext: rows.length > pageSize,
      events: events.map(event => auditProjection(event, event.actorId ? names.get(event.actorId) : undefined)),
    };
  });
}

export async function readOversight(admin: AdminService, now = new Date()) {
  return admin.read(async tx => {
    const cleanup: Prisma.RepositoryAccessGrantWhereInput = { status: { in: ["FAILED_RECONCILIATION", "PENDING_REVOKE"] } };
    const periodStart = new Date(now.getTime() - 30 * 86_400_000);
    const [templates, alerts, cleanupCount, submissions, published, completed, openReports, withdrawalGroups] = await Promise.all([
      tx.repositoryTemplate.findMany({ orderBy: [{ isActive: "desc" }, { displayName: "asc" }], select: {
        displayName: true, slug: true, templateVersion: true, language: true, framework: true,
        isActive: true, hasGitleaksWorkflow: true, hasCiTestWorkflow: true,
      } }),
      tx.repositoryAccessGrant.findMany({ where: cleanup, orderBy: [{ status: "desc" }, { id: "asc" }], take: 25, select: {
        id: true, assignmentId: true, status: true,
        repository: { select: { project: { select: { id: true, opaqueSlug: true } } } },
      } }),
      tx.repositoryAccessGrant.count({ where: cleanup }),
      tx.problemSubmission.count({ where: { state: { not: "DRAFT" } } }),
      tx.project.count({ where: { publishedAt: { not: null } } }),
      tx.project.count({ where: { state: "COMPLETED" } }),
      tx.safetyReport.count({ where: { status: { not: "RESOLVED" } } }),
      tx.auditEvent.groupBy({
        by: ["actorId"], where: { action: "PROJECT_CLAIM_RELEASED", actorId: { not: null }, createdAt: { gte: periodStart } },
        _count: { actorId: true }, having: { actorId: { _count: { gte: 3 } } },
        orderBy: [{ _count: { actorId: "desc" } }, { actorId: "asc" }], take: 20,
      }),
    ]);
    const flags = withdrawalGroups.flatMap(({ actorId, _count }) => actorId ? [{ actorId, count: _count.actorId }] : []);
    return { templates, alerts, cleanupCount, submissions, published, completed, openReports, flags };
  });
}

export async function readReports(admin: AdminService, page: number, status: string) {
  return admin.read(async tx => {
    if (status && !Object.hasOwn(SafetyReportStatus, status)) throw new GovernanceError("Choose a valid report status.");
    const reports = await tx.safetyReport.findMany({
      where: status ? { status: status as SafetyReportStatus } : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize + 1,
      select: { id: true, category: true, details: true, status: true, createdAt: true },
    });
    return { reports: reports.slice(0, pageSize), hasNext: reports.length > pageSize };
  });
}
