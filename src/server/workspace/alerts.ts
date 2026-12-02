import "server-only";
import type { Prisma, PrismaClient, RoleType } from "@prisma/client";
import type { WorkspaceAlert, WorkspaceAlerts } from "@/lib/workspace-alerts";
import { reviewAlertLabel } from "@/lib/workspace-alerts";
import { selectWorkspaceRole } from "@/lib/workspace";
import { ownerSubmissionScope } from "@/server/discovery/owner-scope";
import { AuthError } from "@/server/auth/errors";
import { authUserSelect, projectAuthUser, type AuthUser } from "@/server/auth/user";
import { acceptancePath, reviewDeliveryPath } from "@/lib/acceptance";
import { builderDeliveryPath } from "@/lib/builder";
import { adminAuditPath } from "@/lib/governance";
import { acceptanceScope, reviewReady, submittedAssignment, technicalScope } from "@/server/acceptance/policy";

// Live blockers cannot be dismissed. Explicit projections never join confidential builder records.
export function createAlertService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>) {
  return {
    async read(requestedRole?: RoleType): Promise<WorkspaceAlerts> {
      const session = await resolveUser();
      if (!session) throw new AuthError(401);
      return db.$transaction(async tx => {
        const record = await tx.user.findUnique({ where: { id: session.id }, select: { ...authUserSelect, preference: { select: { activeRole: true } } } });
        if (!record || record.isSuspended) throw new AuthError(401);
        const user = projectAuthUser(record);
        if (requestedRole && !user.roles.includes(requestedRole)) throw new AuthError(403);
        const activeRole = selectWorkspaceRole(user.roles, requestedRole ?? record.preference?.activeRole ?? null);
        const items: WorkspaceAlert[] = [];
        let total = 0;
        if (activeRole === "PROBLEM_OWNER") {
          const requests: Prisma.ProblemSubmissionWhereInput = { ...ownerSubmissionScope(user.id), state: "CLARIFICATION_REQUIRED", privacyNoticeAckAt: { not: null } };
          const organizations: Prisma.OrganizationWhereInput = { members: { some: { userId: user.id } }, eligibilityStatus: "NEEDS_INFO" };
          const [rows, orgs, requestCount, orgCount] = await Promise.all([
            tx.problemSubmission.findMany({ where: requests, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 20, select: { id: true, title: true } }),
            tx.organization.findMany({ where: organizations, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 20, select: { id: true } }),
            tx.problemSubmission.count({ where: requests }), tx.organization.count({ where: organizations }),
          ]);
          const confirmations: Prisma.ProjectWhereInput = { state: "STAKEHOLDER_CONFIRMATION", submission: { ...ownerSubmissionScope(user.id), privacyNoticeAckAt: { not: null } } };
          const [confirmRows, confirmCount] = await Promise.all([
            tx.project.findMany({ where: confirmations, take: 20, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], select: { id: true, opaqueSlug: true,
              specifications: { orderBy: { versionNumber: "desc" }, take: 1, select: { title: true } } } }),
            tx.project.count({ where: confirmations }),
          ]);
          for (const row of confirmRows) items.push({ id: `confirm:${row.id}`, role: "PROBLEM_OWNER", title: `Confirm child specification: ${row.specifications[0]?.title ?? row.opaqueSlug}`,
            preview: "Review this exact child scope, deliverables, and participation terms before publication.", href: `/app/projects/${encodeURIComponent(row.id)}/confirm`, action: "Confirm child specification" });
          total += requestCount + orgCount + confirmCount;
          const feedback = await tx.auditEvent.findMany({ where: {
            entityType: "ProblemSubmission", entityId: { in: rows.map(row => row.id) }, action: "INTAKE_CLARIFICATION_REQUESTED",
          }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], distinct: ["entityId"], select: { entityId: true, rationale: true } });
          for (const row of rows) items.push({ id: `owner:${row.id}`, role: "PROBLEM_OWNER", title: `Clarification requested: ${row.title}`,
            preview: feedback.find(event => event.entityId === row.id)?.rationale?.slice(0, 180) ?? "Your reviewer needs more information.",
            href: `/app/submissions/${encodeURIComponent(row.id)}#clarification-response`, action: "Respond to clarification" });
          for (const row of orgs) items.push({ id: `eligibility:${row.id}`, role: "PROBLEM_OWNER", title: "Eligibility needs more information",
            preview: "More information is needed. Review and update your noncommercial eligibility attestation.", href: `/app/owner/eligibility?record=${encodeURIComponent(row.id)}#eligibility-details-heading`, action: "Update eligibility" });
        }
        if (activeRole === "REVIEWER" || activeRole === "ADMIN") {
          const role = activeRole;
          const requests: Prisma.ProblemSubmissionWhereInput = {
            NOT: ownerSubmissionScope(user.id), privacyNoticeAckAt: { not: null }, AND: [
              { OR: [{ state: { in: ["SUBMITTED", "TRIAGE_IN_PROGRESS", "SPECIFICATION_DRAFTED", "SPECIFICATION_REVIEW"] } }, { state: "DRAFT", aiEscalationReason: { not: null } }] },
              ...(role === "ADMIN" ? [] : [{ OR: [{ intakeReviewerId: null }, { intakeReviewerId: user.id }] }]),
            ],
          };
          const organizations: Prisma.OrganizationWhereInput = { eligibilityStatus: "PENDING", members: { none: { userId: user.id } }, submissions: { none: { ownerId: user.id } } };
          const [rows, orgs, requestCount, orgCount] = await Promise.all([
            tx.problemSubmission.findMany({ where: requests, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 20,
              select: { id: true, state: true, aiEscalationReason: true, intakeReviewerId: true } }),
            tx.organization.findMany({ where: organizations, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 20, select: { id: true } }),
            tx.problemSubmission.count({ where: requests }), tx.organization.count({ where: organizations }),
          ]);
          total += requestCount + orgCount;
          const responded = await tx.auditEvent.findMany({ where: { entityType: "ProblemSubmission", entityId: { in: rows.map(row => row.id) }, action: "DISCOVERY_CLARIFICATION_SUBMITTED" }, select: { entityId: true } });
          for (const row of rows) items.push({ id: `review:${row.id}`, role, title: row.state === "SUBMITTED" || row.aiEscalationReason ? reviewAlertLabel(responded.some(event => event.entityId === row.id), !!row.aiEscalationReason) : "Review needs attention",
            preview: row.intakeReviewerId ? "Open the assigned review to continue." : "Claim this request to inspect its authorized context.",
            href: row.intakeReviewerId || role === "ADMIN" ? `/app/review/${encodeURIComponent(row.id)}` : `/app/review?request=${encodeURIComponent(row.id)}`, action: row.intakeReviewerId || role === "ADMIN" ? "Open review" : "Review and claim" });
          for (const row of orgs) items.push({ id: `attestation:${row.id}`, role, title: "Noncommercial attestation awaiting review", preview: "An eligibility decision is needed.", href: `/app/review/eligibility/${encodeURIComponent(row.id)}`, action: "Review attestation" });
        }
        if (activeRole === "ADMIN") {
          const where = { status: "FAILED_RECONCILIATION" } as const;
          const [grants, count] = await Promise.all([
            tx.repositoryAccessGrant.findMany({
              where, orderBy: { id: "asc" }, take: 20, select: { id: true, repository: {
                select: { project: { select: { opaqueSlug: true } } },
              } },
            }),
            tx.repositoryAccessGrant.count({ where }),
          ]);
          for (const { id, repository: { project } } of grants) items.push({
            id: `repo-revoke:${id}`, role: "ADMIN", title: `Repository access cleanup for ${project.opaqueSlug}`,
            preview: "Reassignment is blocked until GitHub access revocation is verified.",
            href: `${adminAuditPath}#repository-cleanup`, action: "Review repository access",
          });
          total += count;
        }
        if (activeRole === "REVIEWER" || activeRole === "ADMIN" || activeRole === "PROBLEM_OWNER") {
          const role = activeRole;
          const where: Prisma.ProjectWhereInput = role === "PROBLEM_OWNER"
            ? { ...acceptanceScope(user.id), state: "STAKEHOLDER_ACCEPTANCE", assignments: { none: { developerId: user.id }, some: submittedAssignment } }
            : { AND: [reviewReady, technicalScope(user.id, role === "ADMIN")] };
          const [projects, count] = await Promise.all([
            tx.project.findMany({ where, take: 20, orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
              select: { id: true, opaqueSlug: true } }),
            tx.project.count({ where }),
          ]);
          const owner = role === "PROBLEM_OWNER";
          for (const project of projects) items.push({
            id: `delivery:${project.id}`, role, title: `${project.opaqueSlug} is ready for ${owner ? "your review" : "technical verification"}`,
            preview: owner ? "Review the agreed outcomes and decide whether the work meets them." : "Review the submitted revision against the approved specification.",
            href: owner ? acceptancePath(project.id) : reviewDeliveryPath(project.id), action: owner ? "Review deliverable" : "Verify deliverable",
          });
          total += count;
        }
        if (activeRole === "DEVELOPER") {
          const revision = await tx.projectAssignment.findFirst({
            where: { developerId: user.id, status: "IN_PROGRESS", identityUnlocked: true, project: { state: "CHANGES_REQUESTED" } },
            select: { id: true, project: { select: { opaqueSlug: true } } },
          });
          if (revision) {
            items.push({ id: `revision:${revision.id}`, role: "DEVELOPER", title: `Changes requested for ${revision.project.opaqueSlug}`,
              preview: "Read the feedback before submitting your updated work.", href: builderDeliveryPath, action: "View revision feedback" });
            total++;
          }
        }
        return { role: activeRole, items, total };
      }, { isolationLevel: "RepeatableRead", timeout: 15000 });
    },
  };
}
