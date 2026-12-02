import "server-only";

import type { PrismaClient } from "@prisma/client";
import { activeAssignmentStatuses } from "@/lib/builder";
import type { DiscoverySource } from "@/lib/discovery";
import { activeProfile } from "@/lib/project-profile";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";

export async function readAssignedContext(db: PrismaClient, actor: AuthUser | null) {
  if (!actor || !actor.roles.includes("DEVELOPER")) throw new AuthError(actor ? 403 : 401);
  return db.$transaction(async tx => {
    const assignment = await tx.projectAssignment.findFirst({
      where: {
        developerId: actor.id, status: { in: activeAssignmentStatuses }, identityUnlocked: true, unlockedAt: { not: null },
        specificationVersion: { not: null },
        developer: { isSuspended: false, roles: { some: { role: "DEVELOPER" } } },
        project: { state: { in: ["ASSIGNED", "IN_PROGRESS", "TECHNICAL_REVIEW", "CHANGES_REQUESTED", "STAKEHOLDER_ACCEPTANCE"] } },
      },
      select: { projectId: true, specificationVersion: true },
    });
    if (!assignment) return null;

    const specification = await tx.specification.findFirst({
      where: {
        projectId: assignment.projectId, versionNumber: assignment.specificationVersion!,
        isActiveApproved: true, ownerConfirmedAt: { not: null }, techApprovedAt: { not: null },
      },
      select: {
        id: true, title: true, versionNumber: true, problemStatement: true, objective: true, targetUsers: true,
        scopeInclusions: true, scopeExclusions: true, acceptanceCriteria: true, deliverables: true,
        technicalConstraints: true, testingRequirements: true, documentationReqs: true, definitionOfDone: true,
        requirements: { orderBy: [{ code: "asc" }, { id: "asc" }], select: {
          code: true, statement: true,
          sources: { where: { verifiedByHuman: true }, select: { sourceRecordId: true } },
        } },
      },
    });
    if (!specification) return null;
    const project = await tx.project.findUniqueOrThrow({
      where: { id: assignment.projectId },
      select: { opaqueSlug: true, submission: { select: {
        id: true, owner: { select: { displayName: true } }, organization: { select: { legalName: true, websiteUrl: true } },
        profileRevs: { orderBy: { revisionNumber: "desc" }, take: 1, select: { structuredData: true } },
      } } },
    });
    const sourceIds = [...new Set(specification.requirements.flatMap(requirement => requirement.sources.map(link => link.sourceRecordId)))];
    const records = await tx.discoverySourceRecord.findMany({
      where: { id: { in: sourceIds }, submissionId: project.submission.id, authorRole: "STAKEHOLDER" },
      orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }], select: {
        id: true, sequenceNumber: true, inputMode: true, authorRole: true, questionKey: true, questionText: true,
        questionVersion: true, content: true, isRedacted: true, supersededById: true, createdAt: true,
      },
    });
    const sources: DiscoverySource[] = records.map(({ isRedacted, content, questionText, createdAt, ...source }) => ({
      ...source, content: isRedacted ? null : content, questionText: isRedacted ? null : questionText, createdAt: createdAt.toISOString(),
    }));
    const profile = activeProfile(project.submission.profileRevs[0]?.structuredData, sources);
    const authorizedIds = new Set(sources.map(source => source.id));
    const { requirements, ...scope } = specification;
    return {
      slug: project.opaqueSlug, owner: project.submission.owner.displayName, organization: project.submission.organization,
      scope,
      requirements: requirements.map(({ code, statement, sources: links }) => ({
        code, statement, sourceIds: links.map(link => link.sourceRecordId).filter(id => authorizedIds.has(id)),
      })),
      sources, profile: profile.claims.filter(claim => claim.status === "CONFIRMED"),
    };
  }, { isolationLevel: "RepeatableRead" });
}
