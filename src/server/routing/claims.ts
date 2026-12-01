import "server-only";

import { Prisma, type PrismaClient, type ProjectState } from "@prisma/client";
import { activeAssignmentStatuses } from "@/lib/builder";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { readBuilder } from "@/server/builder/service";
import { publicProjectDto, publicProjectSelect } from "@/server/catalog/service";
import { builderRoutingTier, isProjectSlug, openClaimWindow } from "./access";

export class ClaimUnavailable extends Error {
  constructor() { super("This opportunity is no longer available to claim."); }
}

const active = { in: activeAssignmentStatuses };
const approvedSpecification = { isActiveApproved: true, ownerConfirmedAt: { not: null }, techApprovedAt: { not: null } } as const;
const templateSelect = { displayName: true, language: true, framework: true, templateVersion: true } as const;
const opportunitySelect = {
  ...publicProjectSelect,
  project: { select: {
    ...publicProjectSelect.project.select,
    version: true,
    repository: { select: { template: { select: templateSelect } } },
  } },
} as const satisfies Prisma.AnonymousProjectProfileSelect;
type OpportunityRow = Prisma.AnonymousProjectProfileGetPayload<{ select: typeof opportunitySelect }>;

function opportunityDto(row: OpportunityRow) {
  return { ...publicProjectDto(row), starterAvailable: true, starter: row.project.repository!.template, version: row.project.version };
}

const assignmentSelect = {
  id: true,
  specificationVersion: true,
  accessGrant: { select: { status: true } },
  project: { select: { opaqueSlug: true, anonymousProfile: { select: { publicTitle: true, anonymizedAt: true } } } },
} as const satisfies Prisma.ProjectAssignmentSelect;
function assignmentDto(row: Prisma.ProjectAssignmentGetPayload<{ select: typeof assignmentSelect }>) {
  const profile = row.project.anonymousProfile;
  return {
    id: row.id, slug: row.project.opaqueSlug,
    title: profile?.anonymizedAt ? profile.publicTitle : "Current assignment",
    specificationVersion: row.specificationVersion,
    repositoryReady: row.accessGrant?.status === "ACTIVE_VERIFIED",
  };
}

const reopenableStates = new Set<ProjectState>(["ASSIGNED", "IN_PROGRESS", "TECHNICAL_REVIEW", "CHANGES_REQUESTED", "STAKEHOLDER_ACCEPTANCE"]);

export function createClaimService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>, options: {
  allowLocalSandbox?: boolean;
  now?: () => Date;
} = {}) {
  const now = options.now ?? (() => new Date());
  const allowLocalSandbox = options.allowLocalSandbox ?? false;

  async function requireDeveloper() {
    const user = await resolveUser();
    if (!user) throw new AuthError(401);
    if (!user.roles.includes("DEVELOPER")) throw new AuthError(403);
    return user;
  }

  async function mutate<T>(operation: (tx: Prisma.TransactionClient, userId: string) => Promise<T>) {
    const user = await requireDeveloper();
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
          const current = await tx.user.findFirst({
            where: { id: user.id, isSuspended: false, roles: { some: { role: "DEVELOPER" } } }, select: { id: true },
          });
          if (!current) throw new AuthError(403);
          return operation(tx, current.id);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
        if (error.code === "P2034" && attempt < 2) continue;
        if (error.code === "P2002" || error.code === "P2034") throw new ClaimUnavailable();
        throw error;
      }
    }
  }

  async function access(tx: Prisma.TransactionClient, userId: string) {
    const live = await readBuilder(tx, userId, false);
    const local = allowLocalSandbox ? await readBuilder(tx, userId, true) : null;
    const mission = await tx.priorityEligibility.findFirst({
      where: { userId, status: "VERIFIED", verifiedById: { not: null }, verifiedAt: { not: null }, revokedAt: null },
      select: { userId: true },
    });
    return {
      tier: builderRoutingTier(Boolean(mission), live.verifiedReferral),
      liveHandle: live.readiness.readyToClaim ? live.verifiedHandle : null,
      localHandle: local?.readiness.readyToClaim ? local.verifiedHandle : null,
    };
  }

  function available(builder: Awaited<ReturnType<typeof access>>, at: Date): Prisma.AnonymousProjectProfileWhereInput {
    const syntheticRepo = { githubRepoId: { startsWith: "synthetic:" } };
    const sources: Prisma.RepositoryReferenceWhereInput[] = [];
    if (builder.liveHandle) sources.push({ NOT: syntheticRepo });
    if (builder.localHandle) sources.push(syntheticRepo);
    return {
      publishedAt: { lte: at }, anonymizedAt: { not: null },
      project: {
        state: "PUBLISHED", publishedAt: { lte: at }, opaqueSlug: { startsWith: "CS-" },
        routingPolicy: { is: openClaimWindow(builder.tier, at) },
        assignments: { none: { status: active } },
        specifications: { some: approvedSpecification },
        repository: { is: {
          OR: sources,
          isPrivate: true, gitleaksVerified: true, ciWorkflowVerified: true, branchRulesVerified: true, runbookVerified: true,
          template: { isActive: true, hasGitleaksWorkflow: true, hasCiTestWorkflow: true },
          accessGrants: { none: { OR: [
            { status: { in: ["PENDING_REVOKE", "FAILED_RECONCILIATION"] } },
            { assignmentId: { not: null }, status: "ACTIVE_VERIFIED" },
          ] } },
        } },
      },
    };
  }

  async function currentAssignment(userId: string, slug?: string) {
    const row = await db.projectAssignment.findFirst({
      where: { developerId: userId, status: active, ...(slug ? { project: { opaqueSlug: slug } } : {}) },
      select: assignmentSelect,
    });
    return row ? assignmentDto(row) : null;
  }

  return {
    async list(page = 1) {
      const { id } = await requireDeveloper();
      const assignment = await currentAssignment(id);
      if (assignment) return { assignment, ready: false, projects: [], hasNext: false };
      const builder = await access(db, id);
      if (!builder.liveHandle && !builder.localHandle) return { assignment: null, ready: false, projects: [], hasNext: false };
      const size = 12;
      const rows = await db.anonymousProjectProfile.findMany({
        where: available(builder, now()), select: opportunitySelect,
        orderBy: [{ publishedAt: "desc" }, { projectId: "asc" }], skip: (page - 1) * size, take: size + 1,
      });
      return { assignment: null, ready: true, projects: rows.slice(0, size).map(opportunityDto), hasNext: rows.length > size };
    },

    async detail(slug: string) {
      const { id } = await requireDeveloper();
      if (!isProjectSlug(slug)) return null;
      const assignment = await currentAssignment(id, slug);
      if (assignment) return { kind: "assignment" as const, assignment };
      const builder = await access(db, id);
      if (!builder.liveHandle && !builder.localHandle) return null;
      const row = await db.anonymousProjectProfile.findFirst({
        where: { AND: [available(builder, now()), { project: { opaqueSlug: slug } }] }, select: opportunitySelect,
      });
      return row ? { kind: "opportunity" as const, project: opportunityDto(row) } : null;
    },

    async claim(slug: unknown, version: unknown, accepted: boolean) {
      return mutate(async (tx, userId) => {
        if (!accepted || !isProjectSlug(slug) || typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
          throw new ClaimUnavailable();
        }
        const builder = await access(tx, userId);
        if (!builder.liveHandle && !builder.localHandle) throw new ClaimUnavailable();
        const at = now();
        const entry = await tx.anonymousProjectProfile.findFirst({
          where: { AND: [available(builder, at), { project: { opaqueSlug: slug, version } }] },
          select: { projectId: true, project: { select: {
            templateId: true,
            repository: { select: { templateId: true, githubRepoId: true } },
            specifications: { where: approvedSpecification, take: 2, select: { versionNumber: true } },
          } } },
        });
        const repository = entry?.project.repository;
        if (!entry || !repository || entry.project.specifications.length !== 1 ||
            (entry.project.templateId && entry.project.templateId !== repository.templateId)) throw new ClaimUnavailable();

        const handle = repository.githubRepoId.startsWith("synthetic:") ? builder.localHandle : builder.liveHandle;
        if (!handle) throw new ClaimUnavailable();
        const changed = await tx.project.updateMany({
          where: { id: entry.projectId, state: "PUBLISHED", version },
          data: { state: "ASSIGNED", version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new ClaimUnavailable();

        const specificationVersion = entry.project.specifications[0].versionNumber;
        const assignment = await tx.projectAssignment.create({ data: {
          projectId: entry.projectId, developerId: userId, matchedTier: builder.tier,
          specificationVersion, identityUnlocked: true, unlockedAt: at, assignedAt: at,
        }, select: { id: true } });
        await tx.repositoryAccessGrant.create({ data: {
          projectId: entry.projectId, userId, assignmentId: assignment.id, githubUsername: handle, permission: "pull", status: "PENDING_GRANT",
        } });
        await tx.auditEvent.createMany({ data: ["PROJECT_CLAIMED", "IDENTITY_DISCLOSED"].map(action => ({
          actorId: userId, action, entityType: "ProjectAssignment", entityId: assignment.id, metadata: { specificationVersion },
        })) });
      });
    },

    async release(slug: unknown, assignmentId: unknown) {
      return mutate(async (tx, userId) => {
        if (!isProjectSlug(slug) || typeof assignmentId !== "string" || assignmentId.length > 100) throw new ClaimUnavailable();
        const assignment = await tx.projectAssignment.findFirst({
          where: { id: assignmentId, developerId: userId, status: active, project: { opaqueSlug: slug } },
          select: { projectId: true, project: { select: { state: true, version: true } } },
        });
        if (!assignment) throw new ClaimUnavailable();
        const at = now();
        const revoked = await tx.projectAssignment.updateMany({
          where: { id: assignmentId, developerId: userId, status: active },
          data: { status: "WITHDRAWN", identityUnlocked: false, withdrawnAt: at },
        });
        if (revoked.count !== 1) throw new ClaimUnavailable();

        // Only cancel queued, ungranted work. A future grant executor must reserve
        // the work before making a GitHub request so withdrawal can see it in flight.
        await tx.repositoryAccessGrant.updateMany({
          where: {
            assignmentId, status: { in: ["NOT_GRANTED", "PENDING_GRANT"] }, grantedAt: null, lastError: null, readGrantStartedAt: null,
          },
          data: { status: "REVOKED", revokedAt: at },
        });
        await tx.repositoryAccessGrant.updateMany({
          where: {
            assignmentId, status: "ACTIVE_VERIFIED", forkRepoId: { startsWith: "synthetic:fork:" },
            repository: { githubRepoId: { startsWith: "synthetic:" } },
          },
          data: { status: "REVOKED", revokedAt: at },
        });
        await tx.repositoryAccessGrant.updateMany({
          where: { assignmentId, status: { in: ["ACTIVE_VERIFIED", "PENDING_GRANT", "NOT_GRANTED"] } },
          data: { status: "PENDING_REVOKE" },
        });
        const pending = await tx.repositoryAccessGrant.findFirst({
          where: {
            projectId: assignment.projectId,
            OR: [
              { status: { in: ["PENDING_REVOKE", "FAILED_RECONCILIATION"] } },
              { userId, permission: "pull", assignmentId: null, status: { notIn: ["NOT_GRANTED", "REVOKED"] } },
            ],
          },
          select: { id: true },
        });
        // Preserve the original routing policy. An unsafe revocation leaves the
        // project in its current state so neither catalog can offer it again.
        const acceptedDelivery = assignment.project.state === "STAKEHOLDER_ACCEPTANCE" && await tx.acceptanceRecord.findFirst({
          where: { projectId: assignment.projectId, decision: "ACCEPTED", isInvalidated: false }, select: { id: true },
        });
        if (!pending && !acceptedDelivery && reopenableStates.has(assignment.project.state)) {
          const changed = await tx.project.updateMany({
            where: { id: assignment.projectId, version: assignment.project.version, state: assignment.project.state },
            data: { state: "PUBLISHED", version: { increment: 1 } },
          });
          if (changed.count !== 1) throw new ClaimUnavailable();
        }
        await tx.auditEvent.createMany({ data: ["PROJECT_CLAIM_RELEASED", "IDENTITY_ACCESS_REVOKED"].map(action => ({
          actorId: userId, action, entityType: "ProjectAssignment", entityId: assignmentId,
        })) });
      });
    },
  };
}
