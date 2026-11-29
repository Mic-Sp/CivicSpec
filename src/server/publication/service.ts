import "server-only";
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { ownerSubmissionScope } from "@/server/discovery/owner-scope";
import { lockDiscoveryOwner } from "@/server/discovery/interview";
import { mayVerifyEligibility } from "@/server/review/validation";
import { publicationWindows } from "@/server/routing/publication";
import { RepositoryVerificationError, type RepositoryVerifier } from "@/server/github/publication-verifier";
import { anonymousDto, scanAnonymous } from "./anonymization";
import { anonymousSchema, childSchema, publishSchema, readinessKeys, signoffSchema, type AnonymousInput, type ChildInput } from "./validation";

export class PublicationError extends Error {}
export class PublicationUnavailable extends Error { constructor() { super("Project review unavailable."); } }
export const immutablePublicationActions = ["SPECIFICATION_APPROVED", "PROJECT_READINESS_SIGNED_OFF", "PROJECT_PUBLISHED", "PROJECT_OWNER_CONFIRMED"];
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const requirementInclude = { sources: { orderBy: { sourceRecordId: "asc" as const }, include: { sourceRecord: { select: { id: true, submissionId: true, authorRole: true, isRedacted: true, supersededById: true } } } }, derivedFrom: { select: { specificationId: true, statement: true } } } as const;
const specInclude = { requirements: { orderBy: { code: "asc" as const }, include: requirementInclude } };
const projectInclude = {
  template: true, sourceSpecification: { include: specInclude }, anonymousProfile: true, readinessCheck: true, repository: true,
  specifications: { orderBy: { versionNumber: "desc" as const }, take: 1, include: specInclude },
} as const;
type Packet = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;
function profileInput(packet: Packet): AnonymousInput | null {
  const parsed = anonymousSchema.safeParse(packet.anonymousProfile && anonymousDto(packet.anonymousProfile as AnonymousInput));
  return parsed.success ? parsed.data : null;
}
function grounded(packet: Packet, approved = true) {
  const spec = packet.specifications[0];
  return !!spec?.requirements.length && spec.requirements.every(req =>
    req.derivedFrom?.specificationId === packet.sourceSpecificationId && req.statement === req.derivedFrom.statement
    && (!approved || req.status === "CONFIRMED")
    && (req.constraintOrigin ? !!req.constraintRationale?.trim() && !req.sources.length : req.sources.length > 0 && req.sources.every(link =>
      (!approved || link.verifiedByHuman) && link.sourceRecord.submissionId === packet.submissionId && link.sourceRecord.authorRole === "STAKEHOLDER"
      && !link.sourceRecord.isRedacted && !link.sourceRecord.supersededById)));
}
function proofHash(value: Prisma.JsonValue | null) {
  return value && typeof value === "object" && !Array.isArray(value) && typeof value.controlsHash === "string" ? value.controlsHash : null;
}

export function createPublicationService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>, config: {
  governanceMode: string; githubOrganization: string; verifier: RepositoryVerifier; now?: () => Date;
}) {
  const now = config.now ?? (() => new Date());
  async function actor(owner = false) {
    const user = await resolveUser(); if (!user) throw new AuthError(401);
    if (owner ? !user.roles.includes("PROBLEM_OWNER") : !user.roles.some(role => role === "ADMIN" || role === "REVIEWER")) throw new PublicationUnavailable();
    return user;
  }
  async function staff(tx: Prisma.TransactionClient, user: AuthUser) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
    const current = await tx.user.findUnique({ where: { id: user.id }, select: { isSuspended: true, roles: { select: { role: true } } } });
    if (!current || current.isSuspended) throw new AuthError(401);
    if (!current.roles.some(row => row.role === "ADMIN" || row.role === "REVIEWER")) throw new PublicationUnavailable();
    return { ...user, roles: current.roles.map(row => row.role) };
  }
  async function parent(tx: Prisma.TransactionClient, user: AuthUser, id: string, lock = false) {
    if (lock) await tx.$queryRaw`SELECT "id" FROM "ProblemSubmission" WHERE "id" = ${id} FOR UPDATE`;
    const submission = await tx.problemSubmission.findFirst({ where: {
      id, privacyNoticeAckAt: { not: null }, NOT: ownerSubmissionScope(user.id),
      ...(user.roles.includes("ADMIN") ? {} : { intakeReviewerId: user.id }),
    }, select: { id: true, title: true, version: true, state: true, organizationId: true } });
    if (!submission) throw new PublicationUnavailable();
    if (lock && submission.organizationId) await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${submission.organizationId} FOR UPDATE`;
    return submission;
  }
  async function packet(tx: Prisma.TransactionClient, user: AuthUser, id: string, lock = false) {
    const ref = await tx.project.findUnique({ where: { id }, select: { submissionId: true } });
    if (!ref) throw new PublicationUnavailable();
    await parent(tx, user, ref.submissionId, lock);
    if (lock) {
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${id} FOR UPDATE`;
      const links = await tx.project.findUniqueOrThrow({ where: { id }, select: { templateId: true } });
      if (links.templateId) await tx.$queryRaw`SELECT "id" FROM "RepositoryTemplate" WHERE "id" = ${links.templateId} FOR SHARE`;
      await tx.$queryRaw`SELECT d."id" FROM "DiscoverySourceRecord" d JOIN "RequirementSource" rs ON rs."sourceRecordId" = d."id"
        JOIN "Requirement" r ON r."id" = rs."requirementId" JOIN "Specification" s ON s."id" = r."specificationId"
        WHERE s."projectId" = ${id} FOR SHARE OF d`;
      await tx.$queryRaw`SELECT u."id" FROM "User" u WHERE u."id" IN (
        SELECT "ownerId" FROM "ProblemSubmission" WHERE "id" = ${ref.submissionId}
        UNION SELECT om."userId" FROM "OrganizationMember" om JOIN "ProblemSubmission" ps ON ps."organizationId" = om."organizationId" WHERE ps."id" = ${ref.submissionId}
      ) ORDER BY u."id" FOR SHARE`;
    }
    const result = await tx.project.findUnique({ where: { id }, include: projectInclude });
    if (!result) throw new PublicationUnavailable();
    if (await tx.projectAssignment.findFirst({ where: { projectId: id, developerId: user.id }, select: { id: true } })) throw new PublicationUnavailable();
    return result;
  }
  function audit(tx: Prisma.TransactionClient, user: AuthUser, id: string, action: string, metadata: Prisma.InputJsonObject, rationale?: string) {
    return tx.auditEvent.create({ data: { actorId: user.id, entityType: "Project", entityId: id, action, metadata, rationale } });
  }
  function current(item: Packet, version: number) {
    if (item.version !== version) throw new PublicationError("This child project changed. Keep unsaved text and reload before continuing.");
    if (!["DRAFT", "SPECIFICATION_REVIEW", "STAKEHOLDER_CONFIRMATION", "APPROVED"].includes(item.state)) throw new PublicationError("This child project is frozen or closed. Published scope requires a separate reviewed change request.");
  }
  async function eligibility(tx: Prisma.TransactionClient, submissionId: string) {
    const submission = await tx.problemSubmission.findUniqueOrThrow({ where: { id: submissionId }, select: {
      state: true, privacyNoticeAckAt: true, organization: { select: { eligibilityStatus: true, category: true, noncommercialAttest: true, updatedAt: true } },
    } });
    return { ok: ["SPECIFICATION_DRAFTED", "SPECIFICATION_REVIEW", "APPROVED"].includes(submission.state) && !!submission.privacyNoticeAckAt && submission.organization?.eligibilityStatus === "VERIFIED" && mayVerifyEligibility(submission.organization.category, submission.organization.noncommercialAttest), revision: submission.organization?.updatedAt.toISOString() };
  }
  async function privacy(tx: Prisma.TransactionClient, item: Packet, profile: AnonymousInput) {
    const submission = await tx.problemSubmission.findUniqueOrThrow({ where: { id: item.submissionId }, select: {
      owner: { select: { displayName: true, email: true } }, organization: { select: { legalName: true, einOrRegistration: true, websiteUrl: true,
        members: { select: { user: { select: { displayName: true, email: true } } } } } },
    } });
    return scanAnonymous(profile, {
      names: [submission.owner.displayName, submission.organization?.legalName ?? "", ...(submission.organization?.members.map(row => row.user.displayName) ?? [])],
      contacts: [submission.owner.email, submission.organization?.websiteUrl ?? "", ...(submission.organization?.members.map(row => row.user.email) ?? [])],
      registration: [submission.organization?.einOrRegistration ?? ""],
    });
  }
  async function checks(tx: Prisma.TransactionClient, item: Packet, signingActorId?: string) {
    const eligible = await eligibility(tx, item.submissionId);
    const spec = item.specifications[0];
    const profile = profileInput(item);
    const issues = profile ? await privacy(tx, item, profile) : ["Save a complete anonymous profile."];
    const repository = item.repository;
    const repoOk = config.governanceMode === "FREE_FORK_CI" && !!repository && !!proofHash(repository.verificationEvidence)
      && repository.templateId === item.templateId && repository.governanceMode === "FREE_FORK_CI" && repository.isPrivate
      && repository.githubOwner.toLowerCase() === config.githubOrganization.toLowerCase() && repository.githubRepoName === `${item.opaqueSlug.toLowerCase()}-workspace`
      && repository.gitleaksVerified && repository.ciWorkflowVerified && repository.branchRulesVerified && repository.runbookVerified;
    const signer = signingActorId ?? item.readinessCheck?.signedOffById;
    const capacityActive = !!signer && !!await tx.user.findFirst({ where: { id: signer, isSuspended: false, roles: { some: { role: { in: ["REVIEWER", "ADMIN"] } } } }, select: { id: true } });
    const flags = {
      reviewerCapacityBooked: capacityActive,
      ownerEligibilityOk: eligible.ok,
      scopeAndCriteriaOk: !!spec?.isActiveApproved && !!spec.techApprovedAt && !!spec.ownerConfirmedAt && !!spec.ownerConfirmedById && !!spec.deliverables.length && !!spec.acceptanceCriteria.length,
      provenanceVerifiedOk: grounded(item), anonymizationApproved: !!profile && !!item.anonymousProfile?.anonymizedAt && !issues.length,
      termsAndLicenseSet: !!item.licenseSpdx && !!item.maintenanceOwner && !!item.deploymentPlan && !!item.handoffTerms,
      repoControlsVerified: !!repoOk && !!item.template?.isActive && item.template.hasGitleaksWorkflow && item.template.hasCiTestWorkflow,
    };
    return { flags, issues, snapshot: hash({ flags, specId: spec?.id, ownerConfirmedAt: spec?.ownerConfirmedAt, profile, eligibilityRevision: eligible.revision,
      template: item.template, repositoryHash: repository && proofHash(repository.verificationEvidence),
      maintenanceOwner: item.maintenanceOwner, deploymentPlan: item.deploymentPlan, handoffTerms: item.handoffTerms, license: item.licenseSpdx,
      evidence: spec?.requirements.map(req => ({ id: req.id, status: req.status, sources: req.sources })),
    }) };
  }
  async function reset(tx: Prisma.TransactionClient, id: string) { await tx.readinessChecklist.deleteMany({ where: { projectId: id } }); }
  async function draft(tx: Prisma.TransactionClient, user: AuthUser, submissionId: string, data: ChildInput, existing?: Packet) {
    const submission = await parent(tx, user, submissionId, true);
    if (!["SPECIFICATION_REVIEW", "SPECIFICATION_DRAFTED", "APPROVED"].includes(submission.state)) throw new PublicationError("Save and review the parent specification before decomposing this request.");
    if (submission.version !== data.submissionVersion) throw new PublicationError("The parent request changed. Reload before decomposing it.");
    if (!(await eligibility(tx, submissionId)).ok) throw new PublicationError("Verified noncommercial eligibility is required.");
    const source = await tx.specification.findFirst({ where: { submissionId }, orderBy: { versionNumber: "desc" }, include: specInclude });
    if (!source || source.id !== data.specificationId) throw new PublicationError("Select requirements from the latest parent specification.");
    const selected = source.requirements.filter(req => data.requirementIds.includes(req.id));
    if (selected.length !== data.requirementIds.length) throw new PublicationError("Requirements must belong to this parent specification.");
    await tx.$queryRaw`SELECT "id" FROM "RepositoryTemplate" WHERE "id" = ${data.templateId} FOR SHARE`;
    const template = await tx.repositoryTemplate.findFirst({ where: { id: data.templateId, isActive: true, hasGitleaksWorkflow: true, hasCiTestWorkflow: true } });
    if (!template) throw new PublicationError("Select an active template with mandatory security and test workflows.");
    if (existing) current(existing, data.version ?? 0);
    const fields = { templateId: data.templateId, sourceSpecificationId: source.id, complexity: data.complexity, category: data.category, requiredSkills: data.requiredSkills,
      estimatedHoursMin: data.estimatedHoursMin, estimatedHoursMax: data.estimatedHoursMax, licenseSpdx: data.licenseSpdx, maintenanceOwner: data.maintenanceOwner,
      deploymentPlan: data.deploymentPlan, handoffTerms: data.handoffTerms };
    const item = existing ? await tx.project.update({ where: { id: existing.id }, data: { ...fields, state: "SPECIFICATION_REVIEW", version: { increment: 1 } } })
      : await tx.project.create({ data: { ...fields, submissionId, state: "SPECIFICATION_REVIEW" } });
    const { requestId: _receipt, submissionVersion: _parentRevision, version: _revision, specificationId: _parentSpec, requirementIds: _requirements,
      category: _category, requiredSkills: _skills, complexity: _complexity, estimatedHoursMin: _min, estimatedHoursMax: _max,
      licenseSpdx: _license, maintenanceOwner: _maintenance, deploymentPlan: _deployment, handoffTerms: _handoff, ...specFields } = data;
    void [_receipt, _parentRevision, _revision, _parentSpec, _requirements, _category, _skills, _complexity, _min, _max, _license, _maintenance, _deployment, _handoff];
    await tx.specification.updateMany({ where: { projectId: item.id, isActiveApproved: true }, data: { isActiveApproved: false } });
    await tx.specification.create({ data: { ...specFields, projectId: item.id, versionNumber: (existing?.specifications[0]?.versionNumber ?? 0) + 1, draftedById: user.id,
      problemStatement: source.problemStatement, objective: source.objective, targetUsers: source.targetUsers, technicalConstraints: source.technicalConstraints,
      requirements: { create: selected.map(req => ({ code: req.code, statement: req.statement, derivedFromId: req.id, constraintOrigin: req.constraintOrigin,
        constraintRationale: req.constraintRationale, sources: { create: req.sources.map(link => ({ sourceRecordId: link.sourceRecordId })) } })) },
    } });
    await reset(tx, item.id);
    if (existing) {
      await tx.anonymousProjectProfile.updateMany({ where: { projectId: item.id }, data: { anonymizedAt: null, anonymizedById: null } });
      await tx.repositoryReference.updateMany({ where: { projectId: item.id }, data: { gitleaksVerified: false, ciWorkflowVerified: false, branchRulesVerified: false, runbookVerified: false, verifiedAt: null, verificationEvidence: Prisma.DbNull } });
    }
    await tx.problemSubmission.update({ where: { id: submissionId }, data: { state: "APPROVED", version: { increment: 1 } } });
    await audit(tx, user, item.id, existing ? "CHILD_SPECIFICATION_REVISED" : "PROJECT_DECOMPOSED", { requestId: data.requestId, payloadHash: hash(data), sourceSpecificationId: source.id, requirementIds: data.requirementIds });
    return item.id;
  }
  async function repoContext(id: string, user: AuthUser) {
    return db.$transaction(async tx => {
      const item = await packet(tx, user, id);
      if (!item.template) throw new PublicationError("Select an active repository template.");
      return { version: item.version, request: { slug: item.opaqueSlug, templateRepo: item.template.githubTemplateRepo, templateVersion: item.template.templateVersion, licenseSpdx: item.licenseSpdx } };
    });
  }
  return {
    async read(submissionId: string) {
      const user = await actor();
      return db.$transaction(async tx => {
        const submission = await parent(tx, user, submissionId);
        const [source, children, templates] = await Promise.all([
          tx.specification.findFirst({ where: { submissionId }, orderBy: { versionNumber: "desc" }, include: specInclude }),
          tx.project.findMany({ where: { submissionId }, orderBy: { createdAt: "asc" }, include: projectInclude }),
          tx.repositoryTemplate.findMany({ where: { isActive: true }, select: { id: true, displayName: true, templateVersion: true } }),
        ]);
        return { submission, source, templates, children: await Promise.all(children.map(async item => ({ ...item, checks: await checks(tx, item) }))) };
      }, { isolationLevel: "RepeatableRead", timeout: 20000 });
    },
    async create(submissionId: string, input: unknown) {
      const user = await actor(); const parsed = childSchema.safeParse(input);
      if (!parsed.success) throw new PublicationError("Complete the bounded child specification, template, estimates, terms, and requirement selection (up to 12 KB).");
      return db.$transaction(async tx => {
        const currentUser = await staff(tx, user);
        await parent(tx, currentUser, submissionId, true);
        const receipt = await tx.auditEvent.findFirst({ where: { actorId: user.id, action: "PROJECT_DECOMPOSED", metadata: { path: ["requestId"], equals: parsed.data.requestId } }, select: { entityId: true, metadata: true } });
        if (receipt) {
          if (!receipt.metadata || typeof receipt.metadata !== "object" || Array.isArray(receipt.metadata) || receipt.metadata.payloadHash !== hash(parsed.data)) throw new PublicationError("This request receipt was already used for different content.");
          const existing = await packet(tx, currentUser, receipt.entityId);
          if (existing.submissionId !== submissionId) throw new PublicationUnavailable();
          return existing.id;
        }
        return draft(tx, currentUser, submissionId, parsed.data);
      }, { timeout: 20000 });
    },
    async revise(id: string, input: unknown) {
      const user = await actor(); const parsed = childSchema.safeParse(input);
      if (!parsed.success) throw new PublicationError("Complete the revised child specification and required terms.");
      return db.$transaction(async tx => { const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); return draft(tx, currentUser, item.submissionId, parsed.data, item); }, { timeout: 20000 });
    },
    async approve(id: string, version: number, rationale: string, reviewed: boolean) {
      const user = await actor();
      if (!reviewed || !rationale.trim() || rationale.length > 1500) throw new PublicationError("Confirm semantic source support, suitability, and feasibility, and enter an approval rationale.");
      await db.$transaction(async tx => {
        const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, version);
        const spec = item.specifications[0];
        if (!spec || !grounded(item, false) || !(await eligibility(tx, item.submissionId)).ok) throw new PublicationError("Approval requires current grounded requirements and verified noncommercial eligibility.");
        const preview = profileInput(item);
        if (!preview || !item.anonymousProfile?.anonymizedAt || (await privacy(tx, item, preview)).length) throw new PublicationError("Save and review a leak-free anonymous preview before approving this child specification.");
        if (spec.techApprovedAt) throw new PublicationError("This revision is already technically approved.");
        await tx.requirement.updateMany({ where: { specificationId: spec.id }, data: { status: "CONFIRMED" } });
        await tx.requirementSource.updateMany({ where: { requirement: { specificationId: spec.id } }, data: { verifiedByHuman: true } });
        await tx.specification.update({ where: { id: spec.id }, data: { isActiveApproved: true, techApprovedAt: now(), techApprovedById: user.id } });
        await tx.project.update({ where: { id }, data: { state: "STAKEHOLDER_CONFIRMATION", version: { increment: 1 } } });
        await audit(tx, user, id, "SPECIFICATION_APPROVED", { specificationId: spec.id, versionNumber: spec.versionNumber, sourceSpecificationId: item.sourceSpecificationId }, rationale);
      });
    },
    async saveAnonymous(id: string, version: number, input: unknown) {
      const user = await actor(); const parsed = anonymousSchema.safeParse(input);
      if (!parsed.success) throw new PublicationError("Complete every anonymous profile field and valid effort estimates.");
      await db.$transaction(async tx => {
        const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, version);
        if (item.specifications[0]?.ownerConfirmedAt) throw new PublicationError("Revise this child specification before changing its confirmed anonymous scope.");
        const profile = parsed.data;
        if (profile.technicalStack !== item.specifications[0]?.technicalStack || profile.complexity !== item.complexity || profile.estimatedHoursMin !== item.estimatedHoursMin
          || profile.estimatedHoursMax !== item.estimatedHoursMax || profile.publicCategory !== item.category
          || JSON.stringify([...profile.publicSkills].sort()) !== JSON.stringify([...item.requiredSkills].sort())) throw new PublicationError("Anonymous technical stack, category, skills, complexity, and effort must match the current child specification. Revise the child if these need to change.");
        const issues = await privacy(tx, item, parsed.data);
        if (issues.length) throw new PublicationError(`Identity leak blocked: ${issues.join(" ")}`);
        await tx.anonymousProjectProfile.upsert({ where: { projectId: id }, create: { projectId: id, ...parsed.data, anonymizedAt: now(), anonymizedById: user.id }, update: { ...parsed.data, anonymizedAt: now(), anonymizedById: user.id } });
        await reset(tx, id);
        await tx.project.update({ where: { id }, data: { version: { increment: 1 } } });
        await audit(tx, user, id, "ANONYMOUS_PROFILE_VALIDATED", { validator: "identity-gate-v1", profileHash: hash(parsed.data) });
      });
    },
    async verifyRepository(id: string, version: number) {
      const user = await actor(); if (config.governanceMode !== "FREE_FORK_CI") throw new PublicationError("Only FREE_FORK_CI is supported for pilot publication.");
      const context = await repoContext(id, user);
      if (context.version !== version) throw new PublicationError("Reload the latest child project before verifying controls.");
      const proof = await config.verifier.verify(context.request);
      await db.$transaction(async tx => {
        const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, version);
        if (proof.templateRepo !== item.template?.githubTemplateRepo || proof.templateVersion !== item.template.templateVersion) throw new PublicationError("The catalog template changed during verification. Reload and verify again.");
        await tx.repositoryReference.upsert({ where: { projectId: id }, create: { projectId: id, templateId: item.templateId!, githubRepoId: proof.githubRepoId, githubOwner: proof.githubOwner, githubRepoName: proof.githubRepoName,
          governanceMode: "FREE_FORK_CI", isPrivate: true, gitleaksVerified: true, ciWorkflowVerified: true, branchRulesVerified: true, runbookVerified: true, verifiedAt: now(), verificationEvidence: proof },
          update: { templateId: item.templateId!, githubRepoId: proof.githubRepoId, githubOwner: proof.githubOwner, githubRepoName: proof.githubRepoName, governanceMode: "FREE_FORK_CI", isPrivate: true,
            gitleaksVerified: true, ciWorkflowVerified: true, branchRulesVerified: true, runbookVerified: true, verifiedAt: now(), verificationEvidence: proof } });
        await reset(tx, id); await tx.project.update({ where: { id }, data: { version: { increment: 1 } } });
        await audit(tx, user, id, "REPOSITORY_CONTROLS_VERIFIED", { controlsHash: proof.controlsHash });
      });
    },
    async signoff(id: string, input: unknown) {
      const user = await actor(); const parsed = signoffSchema.safeParse(input);
      if (!parsed.success) throw new PublicationError("Every readiness check needs an explicit confirmation and evidence, including reserved reviewer capacity.");
      await db.$transaction(async tx => {
        const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, parsed.data.version);
        const result = await checks(tx, item, user.id);
        if (!Object.values(result.flags).every(Boolean) || item.state !== "APPROVED") throw new PublicationError(`Readiness is blocked by current eligibility, specification/owner confirmation, provenance, anonymous preview, terms, or repository controls. ${result.issues.join(" ")}`);
        const fields = { ...parsed.data.checks, evidence: parsed.data.evidence, signedOffById: user.id, signedOffAt: now(), signedRevision: item.version + 1, snapshotHash: result.snapshot };
        await tx.readinessChecklist.upsert({ where: { projectId: id }, create: { projectId: id, ...fields }, update: fields });
        await tx.project.update({ where: { id }, data: { version: { increment: 1 } } });
        await audit(tx, user, id, "PROJECT_READINESS_SIGNED_OFF", { specificationId: item.specifications[0].id, snapshotHash: result.snapshot, revision: item.version + 1 });
      });
    },
    async publish(id: string, input: unknown) {
      const user = await actor(); const parsed = publishSchema.safeParse(input);
      if (!parsed.success) throw new PublicationError("Enter explicit sequential routing durations (1–720 hours each) and the approved policy rationale.");
      await db.$transaction(async tx => {
        const item = await packet(tx, user, id); current(item, parsed.data.version);
        const ready = item.readinessCheck; const result = await checks(tx, item);
        if (item.state !== "APPROVED" || !ready || !ready.signedOffAt || ready.signedRevision !== item.version || ready.snapshotHash !== result.snapshot
          || !readinessKeys.every(key => ready[key]) || !Object.values(result.flags).every(Boolean)) throw new PublicationError(`Publication blocked: complete and sign off all current readiness gates. ${result.issues.join(" ")}`);
      }, { timeout: 20000 });
      const context = await repoContext(id, user);
      if (context.version !== parsed.data.version) throw new PublicationError("Reload this child project before publishing.");
      const fresh = await config.verifier.verify(context.request);
      await db.$transaction(async tx => {
        const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, parsed.data.version);
        const readiness = item.readinessCheck; const result = await checks(tx, item);
        if (item.state !== "APPROVED" || !readiness || !readiness.signedOffAt || !readiness.signedOffById || readiness.signedRevision !== item.version
          || readiness.snapshotHash !== result.snapshot || !readinessKeys.every(key => readiness[key]) || !Object.values(result.flags).every(Boolean)) throw new PublicationError(`Publication blocked: complete and sign off all current readiness gates. ${result.issues.join(" ")}`);
        if (fresh.controlsHash !== proofHash(item.repository!.verificationEvidence)) throw new PublicationError("Repository controls changed. Verify them again and renew readiness sign-off.");
        const publishedAt = now();
        const windows = publicationWindows(publishedAt, parsed.data.missionHours, parsed.data.partnerHours);
        await tx.routingPolicy.create({ data: { projectId: id, ...windows, updatedById: user.id } });
        await tx.project.update({ where: { id }, data: { state: "PUBLISHED", publishedAt, version: { increment: 1 } } });
        await tx.anonymousProjectProfile.update({ where: { projectId: id }, data: { publishedAt, catalogAvailableAt: windows.generalWindowOpens } });
        await tx.repositoryReference.update({ where: { projectId: id }, data: { verifiedAt: publishedAt, verificationEvidence: fresh } });
        await audit(tx, user, id, "PROJECT_PUBLISHED", { specificationId: item.specifications[0].id, snapshotHash: result.snapshot,
          missionHours: parsed.data.missionHours, partnerHours: parsed.data.partnerHours, controlsHash: fresh.controlsHash }, parsed.data.rationale);
      }, { timeout: 20000 });
    },
    async cancel(id: string, version: number) {
      const user = await actor(); await db.$transaction(async tx => { const currentUser = await staff(tx, user); const item = await packet(tx, currentUser, id, true); current(item, version);
        await tx.project.update({ where: { id }, data: { state: "CANCELLED", version: { increment: 1 } } }); await reset(tx, id);
        await audit(tx, user, id, "CHILD_PROJECT_CANCELLED", {});
      });
    },
    async ownerRead(id: string) {
      const user = await actor(true);
      const item = await db.project.findFirst({ where: { id, submission: { ...ownerSubmissionScope(user.id), privacyNoticeAckAt: { not: null } } }, select: {
        id: true, opaqueSlug: true, state: true, version: true, licenseSpdx: true, maintenanceOwner: true, deploymentPlan: true, handoffTerms: true,
        specifications: { orderBy: { versionNumber: "desc" }, take: 1, select: { id: true, versionNumber: true, title: true, plainLanguageSummary: true, scopeInclusions: true, scopeExclusions: true,
          deliverables: true, acceptanceCriteria: true, testingRequirements: true, documentationReqs: true, definitionOfDone: true, ownerConfirmedAt: true, techApprovedAt: true, requirements: { orderBy: { code: "asc" }, select: { code: true, statement: true } } } },
      } });
      if (!item) throw new PublicationUnavailable();
      return item;
    },
    async confirm(id: string, version: number, specificationId: string, accepted: boolean) {
      const user = await actor(true); if (!accepted) throw new PublicationError("Confirm the exact scope, deliverables, licensing, maintenance, and handoff terms.");
      await db.$transaction(async tx => {
        const ref = await tx.project.findUnique({ where: { id }, select: { submissionId: true } }); if (!ref) throw new PublicationUnavailable();
        await lockDiscoveryOwner(tx, user.id, ref.submissionId);
        await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${id} FOR UPDATE`;
        const item = await tx.project.findUniqueOrThrow({ where: { id }, include: projectInclude }); current(item, version);
        const spec = item.specifications[0];
        if (item.state !== "STAKEHOLDER_CONFIRMATION" || spec?.id !== specificationId || !spec.isActiveApproved || !spec.techApprovedAt || !grounded(item) || !(await eligibility(tx, item.submissionId)).ok) throw new PublicationError("Confirm the latest technically approved revision with current evidence and verified eligibility.");
        await tx.specification.update({ where: { id: spec.id }, data: { ownerConfirmedAt: now(), ownerConfirmedById: user.id } });
        await reset(tx, id); await tx.project.update({ where: { id }, data: { state: "APPROVED", version: { increment: 1 } } });
        await audit(tx, user, id, "PROJECT_OWNER_CONFIRMED", { specificationId: spec.id, versionNumber: spec.versionNumber });
      });
    },
    async ownerProjects() {
      const user = await actor(true);
      return db.project.findMany({ where: { submission: ownerSubmissionScope(user.id) }, orderBy: { createdAt: "desc" }, select: { id: true, opaqueSlug: true, state: true,
        specifications: { orderBy: { versionNumber: "desc" }, take: 1, select: { title: true, versionNumber: true, ownerConfirmedAt: true } } } });
    },
  };
}
export { RepositoryVerificationError };
