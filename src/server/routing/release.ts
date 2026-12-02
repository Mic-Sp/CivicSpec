import "server-only";

import type { Prisma, ProjectState } from "@prisma/client";
import { activeAssignmentStatuses } from "@/lib/builder";
import { ClaimUnavailable } from "./errors";

const active = { in: activeAssignmentStatuses };
const reopenableStates = new Set<ProjectState>(["ASSIGNED", "IN_PROGRESS", "TECHNICAL_REVIEW", "CHANGES_REQUESTED", "STAKEHOLDER_ACCEPTANCE"]);

/** Caller holds the builder's User row lock for this transaction. */
export async function releaseAssignment(tx: Prisma.TransactionClient, { assignmentId, userId, actorId, slug, at, byAdmin = false }: {
  assignmentId: string; userId: string; actorId: string; slug?: string; at: Date; byAdmin?: boolean;
}) {
  await tx.$queryRaw`SELECT id FROM "ProjectAssignment" WHERE id = ${assignmentId} AND "developerId" = ${userId} FOR UPDATE`;
  const assignment = await tx.projectAssignment.findFirst({
    where: { id: assignmentId, developerId: userId, status: active, ...(slug ? { project: { opaqueSlug: slug } } : {}) },
    select: { projectId: true, project: { select: { state: true, version: true } } },
  });
  if (!assignment) throw new ClaimUnavailable();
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
  const releaseAction = byAdmin ? "PROJECT_CLAIM_RELEASED_BY_ADMIN" : "PROJECT_CLAIM_RELEASED";
  await tx.auditEvent.createMany({ data: [releaseAction, "IDENTITY_ACCESS_REVOKED"].map(action => ({
    actorId, action, entityType: "ProjectAssignment", entityId: assignmentId, metadata: { projectId: assignment.projectId },
  })) });
}
