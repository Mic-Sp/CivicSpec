import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import type { createDeliveryService } from "@/server/github/delivery";
import { isHeadSha } from "@/server/github/delivery-adapter";
import {
  acceptanceScope, defectWindowEnd, isVerifiedSubmission, ownerInputSchema, ownerSummarySchema, reviewInputSchema,
  reviewReady, submittedAssignment, technicalScope,
} from "./policy";

export class AcceptanceUnavailable extends Error {}
export class AcceptanceInputError extends Error {}
type Delivery = Pick<ReturnType<typeof createDeliveryService>, "reviewDelivery" | "reconcileRelease">;
type Role = "review" | "owner";

const specSelect = {
  versionNumber: true, title: true, objective: true, deliverables: true, scopeInclusions: true,
  acceptanceCriteria: true, testingRequirements: true,
} as const;
const projectSelect = {
  id: true, opaqueSlug: true, state: true, version: true, completedAt: true, hasDefectWindow: true, maintenanceOwner: true,
  anonymousProfile: { select: { publicTitle: true, sanitizedObjective: true, publicSkills: true, anonymizedAt: true } },
  assignments: { where: submittedAssignment, take: 1, select: {
    id: true, developerId: true, specificationVersion: true, pullRequest: true,
  } },
  specifications: { where: { isActiveApproved: true }, take: 2, select: specSelect },
  repository: { select: { githubRepoId: true, githubOwner: true, githubRepoName: true, isPrivate: true } },
  handoff: { select: { defectWindowEndsAt: true } },
} as const satisfies Prisma.ProjectSelect;

function decisionKey(projectId: string, pullRequestId: string, specVersion: number, deliveredSha: string) {
  return { projectId, pullRequestId, specVersion, deliveredSha, isInvalidated: false };
}

export function createAcceptanceService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>, delivery: Delivery, now = () => new Date()) {
  async function actor(role: Role) {
    const user = await resolveUser();
    if (!user) throw new AuthError(401);
    authorize(user.roles, role);
    return user;
  }

  function authorize(roles: AuthUser["roles"], role: Role) {
    if (role === "owner" ? !roles.includes("PROBLEM_OWNER") : !roles.includes("REVIEWER") && !roles.includes("ADMIN")) {
      throw new AcceptanceUnavailable();
    }
  }

  function scope(user: Pick<AuthUser, "id" | "roles">, role: Role) {
    return role === "owner" ? acceptanceScope(user.id) : technicalScope(user.id, user.roles.includes("ADMIN"));
  }

  async function readCurrent(tx: Prisma.TransactionClient, user: Pick<AuthUser, "id" | "roles">, role: Role, projectId: string) {
    const row = await tx.project.findFirst({
      where: { id: projectId, AND: [scope(user, role), { state: role === "review" ? "TECHNICAL_REVIEW" : "STAKEHOLDER_ACCEPTANCE" }] },
      select: projectSelect,
    });
    const assignment = row?.assignments[0];
    const pull = assignment?.pullRequest;
    const spec = row?.specifications[0];
    if (!row || !assignment || !pull || pull.projectId !== row.id || row.specifications.length !== 1 ||
      !spec || spec.versionNumber !== assignment.specificationVersion || !isVerifiedSubmission(pull, pull.headSha)) {
      throw new AcceptanceUnavailable();
    }
    return { row, assignment, pull, spec, key: decisionKey(row.id, pull.id, spec.versionNumber, pull.headSha) };
  }

  async function approval(tx: Prisma.TransactionClient, key: ReturnType<typeof decisionKey>) {
    const review = await tx.review.findFirst({ where: { ...key, decision: "APPROVED" }, orderBy: { createdAt: "desc" } });
    const summary = ownerSummarySchema.safeParse(review?.ownerSummary);
    if (!review || !summary.success) throw new AcceptanceUnavailable();
    return { review, summary: summary.data };
  }

  async function mutate<T>(role: Role, id: string, process: (
    tx: Prisma.TransactionClient, current: Awaited<ReturnType<typeof readCurrent>>, userId: string,
  ) => Promise<T>) {
    const user = await actor(role);
    return db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      const record = await tx.user.findFirst({
        where: { id: user.id, isSuspended: false }, select: { roles: { select: { role: true } } },
      });
      if (!record) throw new AcceptanceUnavailable();
      const currentActor = { id: user.id, roles: record.roles.map(item => item.role) };
      authorize(currentActor.roles, role);
      const before = await readCurrent(tx, currentActor, role, id);
      await tx.$queryRaw`SELECT id FROM "ProjectAssignment" WHERE id = ${before.assignment.id} FOR UPDATE`;
      // Serialize with delivery/webhooks first, then with project-level changes.
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${id} FOR UPDATE`;
      const current = await readCurrent(tx, currentActor, role, id);
      if (before.assignment.id !== current.assignment.id) throw new AcceptanceUnavailable();
      return process(tx, current, user.id);
    }, { timeout: 60000 });
  }

  async function audit(tx: Prisma.TransactionClient, current: Awaited<ReturnType<typeof readCurrent>>, actorId: string, action: string) {
    await tx.auditEvent.create({ data: {
      actorId, action, entityType: "ProjectAssignment", entityId: current.assignment.id,
      metadata: { projectId: current.row.id, specVersion: current.spec.versionNumber, headSha: current.pull.headSha },
    } });
  }

  async function sendBack(tx: Prisma.TransactionClient, current: Awaited<ReturnType<typeof readCurrent>>) {
    await tx.project.update({ where: { id: current.row.id, version: current.row.version }, data: { state: "CHANGES_REQUESTED", version: { increment: 1 } } });
    await tx.projectAssignment.update({ where: { id: current.assignment.id }, data: { status: "IN_PROGRESS" } });
    await tx.pullRequestReference.update({ where: { id: current.pull.id }, data: { submittedHeadSha: null, submittedAt: null } });
  }

  return {
    async reviewQueue() {
      const user = await actor("review");
      return db.project.findMany({
        where: { AND: [scope(user, "review"), reviewReady] },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 100,
        select: { id: true, opaqueSlug: true, anonymousProfile: { select: { publicTitle: true, anonymizedAt: true } } },
      });
    },

    async review(id: string) {
      const user = await actor("review");
      const { row, spec, pull } = await readCurrent(db, user, "review", id);
      const repo = row.repository;
      return {
        id, slug: row.opaqueSlug, version: row.version, spec,
        pull: { number: pull.prNumber, headSha: pull.headSha, submittedAt: pull.submittedAt,
          url: repo?.isPrivate && !repo.githubRepoId.startsWith("synthetic:")
            ? `https://github.com/${encodeURIComponent(repo.githubOwner)}/${encodeURIComponent(repo.githubRepoName)}/pull/${pull.prNumber}` : null },
      };
    },

    async decideReview(id: string, version: number, sha: string, input: unknown) {
      const parsed = reviewInputSchema.safeParse(input);
      if (!parsed.success) throw new AcceptanceInputError("Complete the review fields. Use plain language for the owner’s summary and test instructions.");
      return mutate("review", id, async (tx, current, reviewerId) => {
        if (version !== current.row.version || !isVerifiedSubmission(current.pull, sha)) return false;
        const proof = await delivery.reviewDelivery(tx, current.assignment.id);
        if (!isVerifiedSubmission(proof.pull, sha)) return false;
        const data = parsed.data;
        if (data.decision === "APPROVE" && data.summary.criteria.length !== current.spec.acceptanceCriteria.length) {
          throw new AcceptanceInputError("Explain how every agreed acceptance criterion was met.");
        }
        if (data.decision === "CHANGES" && data.criterion > current.spec.acceptanceCriteria.length) {
          throw new AcceptanceInputError("Choose an agreed criterion or the general review option.");
        }
        await tx.review.create({ data: {
          ...current.key, reviewerId, decision: data.decision === "APPROVE" ? "APPROVED" : "CHANGES_REQUESTED",
          rationale: data.decision === "APPROVE" ? data.rationale
            : `${data.criterion ? `Criterion ${data.criterion}` : "General review"}\n${data.rationale}\n\nNext step\n${data.nextStep}`,
          ownerSummary: data.decision === "APPROVE" ? data.summary : Prisma.DbNull,
        } });
        if (data.decision === "APPROVE") {
          await tx.project.update({ where: { id, version }, data: { state: "STAKEHOLDER_ACCEPTANCE", version: { increment: 1 } } });
        } else await sendBack(tx, current);
        await audit(tx, current, reviewerId, data.decision === "APPROVE" ? "DELIVERY_TECHNICALLY_APPROVED" : "DELIVERY_TECHNICAL_CHANGES_REQUESTED");
        return true;
      });
    },

    async owner(id: string) {
      const user = await actor("owner");
      const completed = await db.project.findFirst({
        where: { id, state: "COMPLETED", AND: [scope(user, "owner")] },
        select: { opaqueSlug: true, completedAt: true, anonymousProfile: { select: { publicTitle: true } },
          handoff: { select: { defectWindowEndsAt: true } } },
      });
      if (completed) return { kind: "completed" as const, slug: completed.opaqueSlug,
        title: completed.anonymousProfile?.publicTitle ?? "Micro-project", completedAt: completed.completedAt,
        defectWindowEndsAt: completed.handoff?.defectWindowEndsAt ?? null };
      const current = await readCurrent(db, user, "owner", id);
      const { review, summary } = await approval(db, current.key);
      const acceptance = await db.acceptanceRecord.findFirst({ where: { ...current.key, reviewId: review.id, decision: "ACCEPTED" }, select: { id: true } });
      const profile = current.row.anonymousProfile;
      return { kind: "review" as const, slug: current.row.opaqueSlug, title: profile?.anonymizedAt ? profile.publicTitle : "Micro-project",
        version: current.row.version, summary, pending: !!acceptance };
    },

    async decideOwner(id: string, version: number, input: unknown) {
      const parsed = ownerInputSchema.safeParse(input);
      if (!parsed.success) throw new AcceptanceInputError("Confirm your decision or describe the in-scope revision in plain language.");
      const decision = parsed.data;
      const gate = await mutate("owner", id, async (tx, current, userId) => {
        if (current.row.version !== version) return "STALE";
        const { review } = await approval(tx, current.key);
        const prior = await tx.acceptanceRecord.findFirst({ where: { ...current.key, reviewId: review.id, decision: "ACCEPTED" } });
        if (prior) return decision.decision === "REVISE" ? "PENDING" : "FINALIZE";
        if (decision.decision === "FINISH") return "STALE";
        const proof = await delivery.reviewDelivery(tx, current.assignment.id);
        if (!isVerifiedSubmission(proof.pull, current.pull.headSha)) return "STALE";
        await tx.acceptanceRecord.create({ data: {
          ...current.key, acceptedById: userId, reviewId: review.id, acceptedAt: now(),
          decision: decision.decision === "REVISE" ? "REVISION_REQUESTED" : "ACCEPTED",
          notes: decision.decision === "REVISE" ? decision.note : null,
        } });
        if (decision.decision === "REVISE") {
          await tx.review.update({ where: { id: review.id }, data: { isInvalidated: true } });
          await sendBack(tx, current);
          await audit(tx, current, userId, "DELIVERY_OWNER_REVISION_REQUESTED");
          return "REVISED";
        }
        await audit(tx, current, userId, "DELIVERY_OWNER_ACCEPTED");
        return "FINALIZE";
      });
      if (gate !== "FINALIZE") return gate;
      // The acceptance receipt commits before the external merge. Retrying an
      // uncertain merge reconciles the App's original receipt.
      const completion = await mutate("owner", id, async (tx, current, userId) => {
        const { review } = await approval(tx, current.key);
        const accepted = await tx.acceptanceRecord.findFirst({ where: { ...current.key, reviewId: review.id, decision: "ACCEPTED" } });
        if (!accepted) return "STALE";
        const profile = current.row.anonymousProfile;
        if (!profile?.anonymizedAt || !profile.publicTitle || !profile.sanitizedObjective) return "PENDING";
        let mergeCommitSha: string;
        let synthetic: boolean;
        try {
          const proof = await delivery.reviewDelivery(tx, current.assignment.id);
          if (!isVerifiedSubmission(proof.pull, current.pull.headSha)) return "STALE";
          synthetic = proof.synthetic;
          mergeCommitSha = await proof.merge(current.pull.headSha, accepted.acceptedAt);
          if (!isHeadSha(mergeCommitSha)) return "PENDING";
        } catch {
          return "PENDING";
        }
        const completedAt = now();
        await tx.project.update({
          where: { id, version: current.row.version }, data: { state: "COMPLETED", completedAt, version: { increment: 1 } },
        });
        await tx.projectAssignment.update({ where: { id: current.assignment.id }, data: { status: "COMPLETED", identityUnlocked: false } });
        await tx.pullRequestReference.update({ where: { id: current.pull.id }, data: { state: "MERGED", mergedAt: completedAt } });
        await tx.repositoryAccessGrant.updateMany({ where: { assignmentId: current.assignment.id, status: "ACTIVE_VERIFIED" },
          data: synthetic ? { status: "REVOKED", revokedAt: completedAt } : { status: "PENDING_REVOKE" } });
        const defectWindowEndsAt = defectWindowEnd(completedAt, current.row.hasDefectWindow);
        await tx.repositoryHandoff.upsert({ where: { projectId: id },
          create: { projectId: id, handoffMethod: "RETAIN_CIVICSPEC", maintenanceOwner: current.row.maintenanceOwner || "Designated maintainer",
            completedAt, defectWindowEndsAt },
          update: { completedAt, defectWindowEndsAt },
        });
        await tx.contributionRecord.create({ data: {
          projectId: id, assignmentId: current.assignment.id, developerId: current.assignment.developerId,
          specVersion: current.spec.versionNumber, acceptedSha: current.pull.headSha, prNumber: current.pull.prNumber,
          technicalReviewId: review.id, ownerAcceptanceId: accepted.id, mergeCommitSha, synthetic, completedAt,
          neutralTitle: profile.publicTitle, neutralSummary: profile.sanitizedObjective, verifiedSkills: profile.publicSkills,
          milestones: { create: [
            { milestone: "TECHNICAL_REVIEW_PASSED", verifiedById: review.reviewerId, verifiedAt: review.createdAt },
            { milestone: "STAKEHOLDER_ACCEPTED", verifiedById: accepted.acceptedById, verifiedAt: accepted.acceptedAt },
          ] },
        } });
        await audit(tx, current, userId, "DELIVERY_COMPLETED");
        return { assignmentId: current.assignment.id, synthetic };
      });
      if (typeof completion === "string") return completion;
      if (!completion.synthetic) await delivery.reconcileRelease(completion.assignmentId, "owner").catch(() => false);
      return "COMPLETED";
    },
  };
}
