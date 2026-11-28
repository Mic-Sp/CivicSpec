import "server-only";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { currentAnswers, isResolved, questions, unknownAnswer } from "@/lib/discovery";
import { activeProfile, sectionQuestions, sectionSchema, type Profile } from "@/lib/project-profile";
import { canStartPrivateDraft } from "@/lib/owner-intake";
import { ownerCanEditDiscovery } from "@/lib/intake-review";
import { analyzeDiscovery, mergeAnalysis } from "@/server/ai/analyze-discovery";
import { promptVersion, type DiscoveryProvider } from "@/server/ai/discovery-provider";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { lockDiscoveryOwner, readDiscoveryHistory } from "./interview";
import { ownerSubmissionScope } from "./owner-scope";
import { SubmissionUnavailableError } from "./owner-service";

const version = z.number().int().positive();
const updateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("confirm"), version, claim: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ kind: z.literal("correct"), version, section: sectionSchema, question: z.string().min(1).max(400),
    content: z.string().max(4000).refine(value => Boolean(value.trim()) && !value.includes("\u0000") && value.trim() !== unknownAnswer) }).strict(),
  z.object({ kind: z.literal("help"), version }).strict(),
]);
export class ProfileError extends Error {}
export function claimReference(claim: Profile["claims"][number]) {
  return createHash("sha256").update(JSON.stringify(claim)).digest("hex");
}

export const escalationMessages: Record<string, string> = {
  CONTEXT_OVERFLOW: "The complete discovery history exceeds the analysis limit. Your answers are saved and this request is flagged for human assistance.",
  INVALID_ANALYSIS: "The analysis could not be verified. Your saved answers and profile are still available. Retry or ask for human help.",
  PROVIDER_UNAVAILABLE: "Analysis is temporarily unavailable. Your saved answers and profile are still available. Retry or ask for human help.",
  SENSITIVE_DATA: "This request was flagged for human review before further analysis.",
  OWNER_REQUESTED: "You requested human help with this submission.",
  SAFETY_REVIEW: "The analysis recommends human review before proceeding.",
};

export function createProfileService(database: PrismaClient, resolveUser: () => Promise<AuthUser | null>) {
  async function owner() {
    const user = await resolveUser();
    if (!user) throw new AuthError(401);
    if (!user.roles.includes("PROBLEM_OWNER")) throw new SubmissionUnavailableError();
    return user;
  }

  async function load(db: Prisma.TransactionClient, id: string, ownerId: string) {
    const submission = await db.problemSubmission.findFirst({
      where: { id, ...ownerSubmissionScope(ownerId) }, select: {
        id: true, title: true, state: true, version: true, privacyNoticeAckAt: true, aiEscalationReason: true,
        organizationId: true,
        organization: { select: { category: true, noncommercialAttest: true, eligibilityStatus: true } },
        draftState: { select: { preferredMode: true, currentWizardStep: true } },
      },
    });
    if (!submission) throw new SubmissionUnavailableError();
    const sources = submission.privacyNoticeAckAt ? await readDiscoveryHistory(db, id) : [];
    const latest = submission.privacyNoticeAckAt ? await db.projectProfile.findFirst({
      where: { submissionId: id }, orderBy: { revisionNumber: "desc" },
      select: { revisionNumber: true, structuredData: true, modelId: true, promptVersion: true },
    }) : null;
    const profile = activeProfile(latest?.structuredData, sources);
    const editable = ownerCanEditDiscovery(submission.state) && !!submission.privacyNoticeAckAt && !!submission.organization && canStartPrivateDraft(submission.organization);
    const answers = currentAnswers(sources);
    return { submission, sources, profile, latest, editable, verified: editable && submission.organization?.eligibilityStatus === "VERIFIED",
      capturedAnswers: questions.filter(question => isResolved(answers.get(question.key))).length };
  }

  const digest = (snapshot: Awaited<ReturnType<typeof load>>) => createHash("sha256").update(JSON.stringify({
    version: snapshot.submission.version, latest: snapshot.latest?.revisionNumber, profile: snapshot.profile, sources: snapshot.sources,
  })).digest("hex");

  async function lock(tx: Prisma.TransactionClient, id: string, userId: string) {
    await lockDiscoveryOwner(tx, userId, id);
    const row = await tx.problemSubmission.findUniqueOrThrow({ where: { id }, select: { organizationId: true } });
    if (row.organizationId) await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${row.organizationId} FOR UPDATE`;
    return load(tx, id, userId);
  }

  async function save(tx: Prisma.TransactionClient, id: string, revision: number, profile: Profile, model?: string) {
    await tx.projectProfile.create({ data: {
      submissionId: id, revisionNumber: revision + 1, structuredData: profile, modelId: model, promptVersion: model ? promptVersion : null,
    } });
  }

  function audit(tx: Prisma.TransactionClient, userId: string, id: string, action: string, metadata: Prisma.InputJsonObject = {}) {
    return tx.auditEvent.create({ data: { actorId: userId, entityType: "ProblemSubmission", entityId: id, action, metadata } });
  }

  return {
    async read(id: string) {
      const user = await owner();
      const snapshot = await database.$transaction(tx => load(tx, id, user.id), { isolationLevel: "RepeatableRead", timeout: 15000 });
      const { submission, sources, profile, latest, editable, verified, capturedAnswers } = snapshot;
      const clarification = submission.state === "CLARIFICATION_REQUIRED" ? await database.auditEvent.findFirst({
        where: { entityType: "ProblemSubmission", entityId: id, action: "INTAKE_CLARIFICATION_REQUESTED" },
        orderBy: { createdAt: "desc" }, select: { rationale: true },
      }) : null;
      return {
        accountId: user.id, id, title: submission.title, state: submission.state, version: submission.version,
        consent: !!submission.privacyNoticeAckAt, eligibility: submission.organization?.eligibilityStatus ?? null,
        editable, verified, capturedAnswers, sources, profile, clarification: clarification?.rationale ?? null,
        profileRevision: latest?.revisionNumber ?? 0, model: latest?.modelId,
        escalation: submission.aiEscalationReason ? escalationMessages[submission.aiEscalationReason] ?? "A human review was requested." : null,
      };
    },

    async analyze(id: string, expectedVersion: number, provider: DiscoveryProvider, limit: number) {
      const user = await owner();
      const before = await database.$transaction(tx => load(tx, id, user.id), { isolationLevel: "RepeatableRead", timeout: 15000 });
      if (!before.verified) throw new ProfileError("Analysis requires an acknowledged draft and verified noncommercial eligibility.");
      if (before.submission.version !== expectedVersion) throw new ProfileError("The draft changed. Reload it before starting analysis.");
      if (!before.sources.some(source => source.authorRole === "STAKEHOLDER" && isResolved(source))) throw new ProfileError("Save a discovery answer before running analysis.");
      const result = await analyzeDiscovery({ sources: before.sources.filter(source => source.content !== null), profile: before.profile }, provider, limit);
      return database.$transaction(async tx => {
        const current = await lock(tx, id, user.id);
        const metadata = { model: provider.model, promptVersion, submissionVersion: expectedVersion,
          profileRevision: before.latest?.revisionNumber ?? 0 };
        if (!current.verified || digest(current) !== digest(before)) {
          await audit(tx, user.id, id, "DISCOVERY_ANALYSIS", { ...metadata, status: "STALE" });
          return "The draft changed during analysis. The result was discarded. Reload the draft before trying again.";
        }
        let reason: string | null = result.ok ? null : result.reason;
        if (result.ok) {
          const profile = mergeAnalysis(current.profile, result.result);
          await save(tx, id, current.latest?.revisionNumber ?? 0, profile, provider.model);
          if (["MANUAL_REVIEW", "POTENTIALLY_UNSUITABLE"].includes(profile.advisory?.outcome ?? "") && provider.external) reason = "SAFETY_REVIEW";
        }
        await tx.problemSubmission.update({ where: { id }, data: {
          version: { increment: 1 },
          aiEscalationReason: reason ?? (current.submission.aiEscalationReason === "OWNER_REQUESTED" ? "OWNER_REQUESTED" : null),
        } });
        await audit(tx, user.id, id, "DISCOVERY_ANALYSIS", { ...metadata, status: reason ?? "SUCCEEDED" });
        return result.ok ? "Analysis saved. Review the proposed interpretations and their sources." : escalationMessages[result.reason];
      }, { timeout: 15000 });
    },

    async update(id: string, input: unknown) {
      const user = await owner();
      const command = updateSchema.safeParse(input);
      if (!command.success) throw new ProfileError("Check the update and try again. Corrections must be between 1 and 4,000 characters.");
      const change = command.data;
      return database.$transaction(async tx => {
        const current = await lock(tx, id, user.id);
        if (!current.submission.privacyNoticeAckAt || !ownerCanEditDiscovery(current.submission.state)) throw new ProfileError("This request is outside draft discovery.");
        if (current.submission.version !== change.version) throw new ProfileError("The draft changed. Keep any unsaved text and reload before saving.");
        if (change.kind !== "help" && !current.editable) throw new ProfileError("Check owner eligibility before editing the profile.");
        if (change.kind === "help") {
          // Keep a more specific overflow/safety reason on the submission while recording the explicit help request.
          await tx.problemSubmission.update({ where: { id }, data: {
            version: { increment: 1 }, aiEscalationReason: current.submission.aiEscalationReason ?? "OWNER_REQUESTED",
          } });
          await audit(tx, user.id, id, "DISCOVERY_HELP_REQUESTED");
          return "Human help requested.";
        }

        const profile = current.profile;
        if (change.kind === "confirm") {
          const index = profile.claims.findIndex(item => claimReference(item) === change.claim);
          const claim = profile.claims[index];
          if (!claim || !["PROPOSED", "INFERRED"].includes(claim.status)) throw new ProfileError("This interpretation is unavailable for confirmation.");
          profile.claims[index] = { ...claim, status: "CONFIRMED" };
          profile.followUps = profile.followUps.filter(item => item.section !== claim.section);
          await audit(tx, user.id, id, "PROFILE_CLAIM_CONFIRMED", { section: claim.section, sourceIds: claim.sourceIds });
        } else {
          const key = `profile.${change.section}`;
          const previous = current.sources.findLast(source => source.authorRole === "STAKEHOLDER" && source.questionKey === key && !source.supersededById);
          const question = profile.followUps.find(item => item.section === change.section)?.question ?? sectionQuestions[change.section];
          if (question !== change.question) throw new ProfileError("The follow-up changed. Reload before saving your answer.");
          const source = await tx.discoverySourceRecord.create({ data: {
            submissionId: id, authorRole: "STAKEHOLDER", authorUserId: user.id, inputMode: "WIZARD",
            questionKey: key, questionVersion: promptVersion, questionText: question,
            content: change.content, sequenceNumber: (current.sources.at(-1)?.sequenceNumber ?? 0) + 1,
          } });
          if (previous) await tx.discoverySourceRecord.update({ where: { id: previous.id }, data: { supersededById: source.id } });
          const replacedIds = [...new Set(profile.claims.filter(claim => claim.section === change.section).flatMap(claim => claim.sourceIds))];
          profile.claims = profile.claims.filter(claim => claim.section !== change.section && (!previous || !claim.sourceIds.includes(previous.id)));
          profile.claims.push({ section: change.section, status: "CONFIRMED", statement: change.content, sourceIds: [source.id] });
          profile.followUps = profile.followUps.filter(item => item.section !== change.section);
          profile.advisory = null;
          await audit(tx, user.id, id, "PROFILE_CORRECTED", { section: change.section, sourceId: source.id, replacedIds });
        }
        if (profile.claims.length > 60) throw new ProfileError("This profile needs human help before adding more interpretations.");
        await save(tx, id, current.latest?.revisionNumber ?? 0, profile);
        await tx.problemSubmission.update({ where: { id }, data: { version: { increment: 1 } } });
        return change.kind === "confirm" ? "Interpretation confirmed." : "Correction saved as a new source record.";
      }, { timeout: 15000 });
    },
  };
}
