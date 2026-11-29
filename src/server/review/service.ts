import "server-only";

import type { Prisma, PrismaClient, RoleType } from "@prisma/client";
import { hasIntakeReviewRole } from "@/lib/intake-review";
import { ownerSubmissionScope } from "@/server/discovery/owner-scope";
import { activeProfile } from "@/lib/project-profile";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { readDiscoveryHistory } from "@/server/discovery/interview";
import { clarificationSchema, draftSchema, eligibilityDecisionSchema, mayVerifyEligibility } from "./validation";

export class ReviewUnavailable extends Error {
  constructor() { super("Review item unavailable."); }
}
export class ReviewError extends Error {}

const staff: RoleType[] = ["REVIEWER", "ADMIN"];
const queueWork: Prisma.ProblemSubmissionWhereInput = {
  privacyNoticeAckAt: { not: null },
  OR: [
    { state: { in: ["SUBMITTED", "TRIAGE_IN_PROGRESS", "SPECIFICATION_DRAFTED", "SPECIFICATION_REVIEW", "CLARIFICATION_REQUIRED"] } },
    { state: "APPROVED", projects: { some: { state: { in: ["DRAFT", "SPECIFICATION_REVIEW", "STAKEHOLDER_CONFIRMATION", "APPROVED"] } } } },
    { state: "DRAFT", aiEscalationReason: { not: null } },
  ],
};
const submissionFields = {
  id: true, title: true, state: true, intakeReviewerId: true, ownerId: true, organizationId: true,
  version: true, aiEscalationReason: true, createdAt: true, updatedAt: true,
  organization: { select: { id: true, eligibilityStatus: true, category: true, noncommercialAttest: true } },
} as const satisfies Prisma.ProblemSubmissionSelect;

const organizationFields = {
  id: true, legalName: true, websiteUrl: true, category: true, einOrRegistration: true,
  noncommercialAttest: true, eligibilityStatus: true, reviewNotes: true, verifiedAt: true, updatedAt: true,
} as const satisfies Prisma.OrganizationSelect;

const templateFields = { id: true, displayName: true, templateVersion: true } as const;

function complexity(value: unknown): string | null {
  if (value && typeof value === "object" && "advisory" in value) {
    const advisory = value.advisory;
    if (advisory && typeof advisory === "object" && "complexity" in advisory) {
      const tier = advisory.complexity;
      if (typeof tier === "string" && ["FOUNDATIONAL", "INTERMEDIATE", "ADVANCED"].includes(tier)) return tier;
    }
  }
  return null;
}

export function reviewFlag(reason: string | null) {
  switch (reason) {
    case "CONTEXT_OVERFLOW": return "Context limit exceeded";
    case "OWNER_REQUESTED": return "Owner requested help";
    case "SAFETY_REVIEW": case "SENSITIVE_DATA": return "Safety review requested";
    case "PROVIDER_UNAVAILABLE": case "INVALID_ANALYSIS": return "Analysis needs attention";
    default: return reason ? "Needs human review" : null;
  }
}

export function createReviewService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>) {
  async function actor() {
    const user = await resolveUser();
    if (!user) throw new AuthError(401);
    if (!hasIntakeReviewRole(user.roles)) throw new ReviewUnavailable();
    return user;
  }

  async function lockStaff(tx: Prisma.TransactionClient, user: AuthUser) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
    const current = await tx.user.findUnique({
      where: { id: user.id },
      select: { isSuspended: true, roles: { where: { role: { in: staff } }, select: { role: true } } },
    });
    if (!current || current.isSuspended) throw new AuthError(401);
    if (!current.roles.length) throw new ReviewUnavailable();
    return { ...user, roles: current.roles.map(({ role }) => role) };
  }

  async function load(tx: Prisma.TransactionClient, user: AuthUser, id: string, claim = false) {
    const assignment: Prisma.ProblemSubmissionWhereInput = user.roles.includes("ADMIN") ? {}
      : claim ? { OR: [{ intakeReviewerId: null }, { intakeReviewerId: user.id }] } : { intakeReviewerId: user.id };
    const submission = await tx.problemSubmission.findFirst({
      where: { id, NOT: ownerSubmissionScope(user.id), AND: [{ OR: [queueWork, { state: "APPROVED", privacyNoticeAckAt: { not: null } }] }, assignment] },
      select: submissionFields,
    });
    if (!submission) throw new ReviewUnavailable();
    return submission;
  }

  async function writeItem(tx: Prisma.TransactionClient, caller: AuthUser, id: string, claim = false) {
    const user = await lockStaff(tx, caller);
    await load(tx, user, id, claim);
    await tx.$queryRaw`SELECT "id" FROM "ProblemSubmission" WHERE "id" = ${id} FOR UPDATE`;
    return load(tx, user, id, claim);
  }

  function audit(tx: Prisma.TransactionClient, reviewer: AuthUser, id: string, action: string, metadata: Prisma.InputJsonObject, rationale?: string) {
    return tx.auditEvent.create({ data: { actorId: reviewer.id, entityType: "ProblemSubmission", entityId: id, action, metadata, rationale } });
  }

  function eligibleOrganization(user: AuthUser, id: string): Prisma.OrganizationWhereInput {
    return { id, members: { none: { userId: user.id } }, submissions: { none: { ownerId: user.id } } };
  }

  return {
    async queue(page = 1, requestId?: string) {
      const user = await actor();
      const currentPage = Number.isInteger(page) && page > 0 && page <= 1000 ? page : 1;
      const limit = 20;
      const skip = (currentPage - 1) * limit;
      const [rows, verifications] = await Promise.all([
        db.problemSubmission.findMany({
          where: { ...(requestId ? { id: requestId } : {}), NOT: ownerSubmissionScope(user.id), AND: [queueWork] }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip, take: limit + 1,
          select: { id: true, title: true, state: true, intakeReviewerId: true, aiEscalationReason: true, createdAt: true,
            profileRevs: { orderBy: { revisionNumber: "desc" }, take: 1, select: { structuredData: true } } },
        }),
        db.organization.findMany({
          where: { members: { none: { userId: user.id } }, submissions: { none: { ownerId: user.id } },
            OR: [{ eligibilityStatus: { in: ["PENDING", "NEEDS_INFO"] } }, { eligibilityStatus: "DEFERRED", reviewNotes: null }] },
          orderBy: [{ updatedAt: "asc" }, { id: "asc" }], skip, take: limit + 1,
          select: { id: true, legalName: true, eligibilityStatus: true, category: true, updatedAt: true },
        }),
      ]);
      const entries = rows.slice(0, limit);
      const submitted = await db.auditEvent.findMany({
        where: { entityType: "ProblemSubmission", entityId: { in: entries.map(item => item.id) }, action: "DISCOVERY_SUBMITTED" },
        orderBy: { createdAt: "desc" }, distinct: ["entityId"], select: { entityId: true, createdAt: true },
      });
      return {
        requests: entries.map(({ profileRevs, intakeReviewerId, aiEscalationReason, ...item }) => ({
          ...item, queuedAt: submitted.find(event => event.entityId === item.id)?.createdAt ?? item.createdAt,
          complexity: complexity(profileRevs[0]?.structuredData), flag: reviewFlag(aiEscalationReason),
          assigned: Boolean(intakeReviewerId), canOpen: intakeReviewerId === user.id || user.roles.includes("ADMIN"),
        })),
        verifications: verifications.slice(0, limit), page: currentPage, more: rows.length > limit || verifications.length > limit,
        asOf: Date.now(),
      };
    },

    async claim(id: string) {
      const user = await actor();
      await db.$transaction(async tx => {
        const item = await writeItem(tx, user, id, true);
        if (item.intakeReviewerId === user.id) return;
        if (item.intakeReviewerId) throw new ReviewUnavailable();
        await tx.problemSubmission.update({ where: { id }, data: { intakeReviewerId: user.id, version: { increment: 1 } } });
        await audit(tx, user, id, "INTAKE_REVIEW_CLAIMED", {});
      });
    },

    async readEligibility(id: string) {
      const user = await actor();
      const result = await db.organization.findFirst({ where: eligibleOrganization(user, id), select: organizationFields });
      if (!result) throw new ReviewUnavailable();
      return result;
    },

    async decideEligibility(id: string, input: unknown) {
      const user = await actor();
      const parsed = eligibilityDecisionSchema.safeParse(input);
      if (!parsed.success) throw new ReviewError("Choose a decision and enter reviewer notes (up to 1,500 characters).");
      const { revision, decision, notes } = parsed.data;
      await db.$transaction(async tx => {
        await lockStaff(tx, user);
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id} FOR UPDATE`;
        const entry = await tx.organization.findFirst({ where: eligibleOrganization(user, id), select: organizationFields });
        if (!entry) throw new ReviewUnavailable();
        if (entry.updatedAt.toISOString() !== revision) throw new ReviewError("This attestation changed. Reload before recording a decision.");
        const canVerify = mayVerifyEligibility(entry.category, entry.noncommercialAttest);
        if (!canVerify && decision !== "DEFERRED") throw new ReviewError("Commercial or unattested records must be deferred.");
        if (canVerify && decision === "DEFERRED") throw new ReviewError("Use Deferred for commercial or unattested records.");
        await tx.organization.update({ where: { id }, data: {
          eligibilityStatus: decision, reviewNotes: notes,
          verifiedById: decision === "VERIFIED" ? user.id : null,
          verifiedAt: decision === "VERIFIED" ? new Date() : null,
        } });
        await tx.auditEvent.create({ data: {
          entityType: "Organization", entityId: id, actorId: user.id, action: "OWNER_ELIGIBILITY_REVIEWED",
          metadata: { previousStatus: entry.eligibilityStatus, decision },
        } });
      });
    },

    async read(id: string) {
      const user = await actor();
      return db.$transaction(async tx => {
        const submission = await load(tx, user, id);
        const hasChildren = !!await tx.project.findFirst({ where: { submissionId: id }, select: { id: true } });
        const [sources, latest, spec, templates, clarification] = await Promise.all([
          readDiscoveryHistory(tx, id),
          tx.projectProfile.findFirst({ where: { submissionId: id }, orderBy: { revisionNumber: "desc" }, select: { structuredData: true } }),
          tx.specification.findFirst({
            where: { submissionId: id }, orderBy: { versionNumber: "desc" },
            include: { requirements: { orderBy: { code: "asc" }, include: { sources: { select: { sourceRecordId: true } } } } },
          }),
          tx.repositoryTemplate.findMany({ where: { isActive: true }, orderBy: { displayName: "asc" }, select: templateFields }),
          tx.auditEvent.findFirst({
            where: { entityType: "ProblemSubmission", entityId: id, action: "INTAKE_CLARIFICATION_REQUESTED" },
            orderBy: { createdAt: "desc" }, select: { rationale: true },
          }),
        ]);
        return { id, hasChildren, title: submission.title, state: submission.state, version: submission.version,
          eligibility: submission.organization?.eligibilityStatus,
          flag: reviewFlag(submission.aiEscalationReason),
          profile: activeProfile(latest?.structuredData, sources), sources, spec, templates,
          clarification: clarification?.rationale,
          canSave: !hasChildren && !["DRAFT", "CLARIFICATION_REQUIRED"].includes(submission.state) && submission.organization?.eligibilityStatus === "VERIFIED"
            && mayVerifyEligibility(submission.organization.category, submission.organization.noncommercialAttest),
          canClarify: !hasChildren && submission.state !== "CLARIFICATION_REQUIRED",
        };
      }, { isolationLevel: "RepeatableRead", timeout: 15000 });
    },

    async save(id: string, input: unknown) {
      const user = await actor();
      const parsed = draftSchema.safeParse(input);
      if (!parsed.success) throw new ReviewError("Complete the required draft fields. Each requirement needs current evidence or an explicit constraint rationale. Keep the total draft under 12 KB.");
      const { version, requirements, ...draft } = parsed.data;
      return db.$transaction(async tx => {
        const item = await writeItem(tx, user, id);
        if (await tx.project.findFirst({ where: { submissionId: id }, select: { id: true } })) throw new ReviewError("Manage each child specification after decomposition. Parent changes cannot silently alter child scope.");
        if (item.version !== version) throw new ReviewError("This request has a newer revision. Reload before saving.");
        if (["DRAFT", "CLARIFICATION_REQUIRED"].includes(item.state) || !item.organizationId) throw new ReviewError("The owner must submit the request before you can save a specification.");
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${item.organizationId} FOR UPDATE`;
        const organization = await tx.organization.findUnique({ where: { id: item.organizationId }, select: { category: true, noncommercialAttest: true, eligibilityStatus: true } });
        if (!organization || !mayVerifyEligibility(organization.category, organization.noncommercialAttest) || organization.eligibilityStatus !== "VERIFIED") {
          throw new ReviewError("Verified noncommercial eligibility is required before saving a specification.");
        }
        if (draft.templateId) {
          await tx.$queryRaw`SELECT "id" FROM "RepositoryTemplate" WHERE "id" = ${draft.templateId} FOR SHARE`;
          const template = await tx.repositoryTemplate.findFirst({ where: { id: draft.templateId, isActive: true }, select: { id: true } });
          if (!template) throw new ReviewError("Choose an active repository template.");
        }
        const sourceIds = [...new Set(requirements.flatMap(row => row.sourceIds))];
        const sources = await tx.discoverySourceRecord.findMany({
          where: { id: { in: sourceIds }, submissionId: id, authorRole: "STAKEHOLDER", isRedacted: false, supersededById: null },
          select: { id: true },
        });
        if (sources.length !== sourceIds.length) throw new ReviewError("A requirement references unavailable evidence. Select a current answer from this request.");
        const previous = await tx.specification.findFirst({ where: { submissionId: id }, orderBy: { versionNumber: "desc" }, select: { versionNumber: true } });
        const versionNumber = (previous?.versionNumber ?? 0) + 1;
        const result = await tx.specification.create({
          data: {
            ...draft, submissionId: id, draftedById: user.id, versionNumber,
            requirements: { create: requirements.map((row, index) => ({
              code: `REQ-${String(index + 1).padStart(2, "0")}`, statement: row.statement,
              constraintOrigin: row.origin === "SOURCE" ? null : row.origin,
              constraintRationale: row.origin === "SOURCE" ? null : row.rationale,
              sources: { create: row.sourceIds.map(sourceRecordId => ({ sourceRecordId })) },
            })) },
          }, select: { id: true },
        });
        await tx.problemSubmission.update({ where: { id }, data: {
          state: "SPECIFICATION_REVIEW", version: { increment: 1 }, intakeReviewerId: item.intakeReviewerId ?? user.id,
        } });
        await audit(tx, user, id, "INTAKE_SPECIFICATION_SAVED", { specificationId: result.id, versionNumber });
        return versionNumber;
      }, { timeout: 15000 });
    },

    async clarify(id: string, input: unknown) {
      const user = await actor();
      const parsed = clarificationSchema.safeParse(input);
      if (!parsed.success) throw new ReviewError("Enter feedback the owner can act on (up to 1,500 characters).");
      const { version, feedback } = parsed.data;
      await db.$transaction(async tx => {
        const item = await writeItem(tx, user, id);
        if (await tx.project.findFirst({ where: { submissionId: id }, select: { id: true } })) throw new ReviewError("Manage each child specification after decomposition. Parent changes cannot silently alter child scope.");
        if (item.version !== version) throw new ReviewError("This request has a newer revision. Reload before requesting clarification.");
        if (item.state === "CLARIFICATION_REQUIRED") throw new ReviewError("This request is already waiting for clarification.");
        await tx.problemSubmission.update({ where: { id }, data: {
          state: "CLARIFICATION_REQUIRED", version: { increment: 1 }, intakeReviewerId: item.intakeReviewerId ?? user.id,
        } });
        await audit(tx, user, id, "INTAKE_CLARIFICATION_REQUESTED", { priorState: item.state }, feedback);
      });
    },
  };
}
