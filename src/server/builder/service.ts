import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { activeAssignmentStatuses, calibrationExercise, type calibrationLabels } from "@/lib/builder";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { checkCalibrationSolution } from "./exercise";

export class BuilderInputError extends Error {}

export function localBuilderSandboxEnabled(appUrl: string, mode: string, explicitlyEnabled: boolean) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(appUrl).hostname) &&
    (mode !== "production" || explicitlyEnabled);
}

const githubHandle = z.string().trim().regex(/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i).transform(value => value.toLowerCase());

export async function readBuilder(db: Prisma.TransactionClient, userId: string, allowLocalSandbox: boolean) {
  const builder = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      developerProfile: { select: { githubUserId: true, githubUsername: true, githubVerifiedAt: true } },
      assignments: { where: { status: { in: activeAssignmentStatuses } }, select: { id: true }, take: 1 },
      partnerReferrals: {
        where: { status: "VERIFIED", consentRecorded: true, verifiedAt: { not: null }, verifiedById: { not: null } },
        select: { id: true },
        take: 1,
      },
    },
  });
  const profile = builder.developerProfile;
  const simulated = profile?.githubUserId?.startsWith("synthetic:") || profile?.githubUserId?.startsWith("local:") || false;
  const verifiedHandle = profile?.githubVerifiedAt && profile.githubUsername && profile.githubUserId &&
    (!simulated || allowLocalSandbox) ? profile.githubUsername : null;
  const verifiedReferral = builder.partnerReferrals.length > 0;
  const assignmentAvailable = builder.assignments.length === 0;
  const attempt = verifiedHandle ? await db.sandboxCalibration.findFirst({
    where: {
      userId,
      githubUsername: { equals: verifiedHandle, mode: "insensitive" },
      AND: [
        { OR: [{ localExerciseVersion: null }, ...(allowLocalSandbox ? [{ localExerciseVersion: calibrationExercise.version }] : [])] },
        { OR: [{ passed: false }, { passed: true, testsPassed: true, secretsClean: true, workflowValid: true, evaluatedAt: { not: null } }] },
      ],
    },
    orderBy: [{ passed: "desc" }, { evaluatedAt: { sort: "desc", nulls: "first" } }, { id: "desc" }],
    select: { id: true, passed: true, evaluatedAt: true, localExerciseVersion: true, failureReason: true, localSolutionDigest: true, headSha: true },
  }) : null;
  const status: keyof typeof calibrationLabels = attempt?.passed ? "PASSED" : verifiedReferral ? "BYPASSED" : attempt ? "IN_PROGRESS" : "NOT_STARTED";

  return {
    verifiedHandle,
    verifiedReferral,
    attempt,
    readiness: {
      github: { handle: profile?.githubUsername ?? null, verified: Boolean(verifiedHandle), simulated },
      assignmentAvailable,
      readyToClaim: Boolean(verifiedHandle) && assignmentAvailable && (status === "PASSED" || status === "BYPASSED"),
      calibration: {
        status,
        attemptToken: attempt?.localExerciseVersion && !attempt.passed
          ? `${attempt.id}:${attempt.evaluatedAt?.getTime() ?? "open"}` : null,
        lastFailure: attempt?.evaluatedAt && !attempt.passed
          ? attempt.localExerciseVersion ? attempt.failureReason : "The previous checks failed. Submit a new solution to try again."
          : null,
        solutionDigest: attempt?.passed ? attempt.localSolutionDigest : null,
        headSha: attempt?.passed ? attempt.headSha : null,
      },
    },
  };
}

export function createBuilderService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>, allowLocalSandbox = false) {
  async function requireDeveloper() {
    const user = await resolveUser();
    if (!user) throw new AuthError(401);
    if (!user.roles.includes("DEVELOPER")) throw new AuthError(403);
    return user;
  }

  async function mutate<T>(write: (tx: Prisma.TransactionClient, userId: string) => Promise<T>) {
    const { id } = await requireDeveloper();
    if (!allowLocalSandbox) throw new BuilderInputError("The local sandbox is unavailable.");
    return db.$transaction(async tx => {
      // Serialize local identity bindings and attempt transitions for this builder.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
      return write(tx, id);
    });
  }

  return {
    async read() {
      const { id } = await requireDeveloper();
      return (await readBuilder(db, id, allowLocalSandbox)).readiness;
    },

    async bindLocalHandle(value: unknown) {
      return mutate(async (tx, userId) => {
        const handle = githubHandle.safeParse(value);
        if (!handle.success) throw new BuilderInputError("Use 1 to 39 letters, digits, or single hyphens between letters or digits.");
        const username = handle.data;
        const existing = await tx.developerProfile.findUnique({
          where: { userId },
          select: { githubUserId: true, githubUsername: true, githubVerifiedAt: true },
        });
        if (existing?.githubVerifiedAt) {
          if (existing.githubUsername?.toLowerCase() === username && existing.githubUserId === `local:${username}`) return;
          throw new BuilderInputError("This account already has a verified GitHub handle.");
        }
        const taken = await tx.developerProfile.findFirst({
          where: { githubUsername: { equals: username, mode: "insensitive" }, githubVerifiedAt: { not: null } },
          select: { id: true },
        });
        if (taken) throw new BuilderInputError("That test handle is unavailable. Choose another.");
        const identity = { githubUserId: `local:${username}`, githubUsername: username, githubVerifiedAt: new Date() };
        try {
          await tx.developerProfile.upsert({
            where: { userId },
            create: { userId, skills: [], interests: [], ...identity },
            update: identity,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new BuilderInputError("That test handle is unavailable. Choose another.");
          }
          throw error;
        }
        await tx.auditEvent.create({ data: { actorId: userId, entityType: "User", entityId: userId, action: "LOCAL_GITHUB_HANDLE_BOUND" } });
      });
    },

    async start() {
      return mutate(async (tx, userId) => {
        const { verifiedHandle, attempt } = await readBuilder(tx, userId, true);
        if (!verifiedHandle) throw new BuilderInputError("Verify a GitHub handle before starting calibration.");
        if (attempt?.passed || attempt?.localExerciseVersion) return;
        await tx.sandboxCalibration.create({
          data: { userId, githubUsername: verifiedHandle, localExerciseVersion: calibrationExercise.version, evaluatedAt: null },
        });
      });
    },

    async submit(attemptToken: unknown, solution: unknown) {
      return mutate(async (tx, userId) => {
        const { verifiedHandle, attempt, readiness } = await readBuilder(tx, userId, true);
        if (!verifiedHandle) throw new BuilderInputError("Verify a GitHub handle before submitting calibration.");
        if (!attempt || typeof attemptToken !== "string" || readiness.calibration.attemptToken !== attemptToken) {
          throw new BuilderInputError("This attempt has changed. Reload calibration and try again.");
        }
        if (typeof solution !== "string") throw new BuilderInputError("Enter the solution as JSON.");
        const result = checkCalibrationSolution(solution);
        const evaluatedAt = new Date(Math.max(Date.now(), (attempt.evaluatedAt?.getTime() ?? 0) + 1));
        const data = { ...result, evaluatedAt };
        // Finalize the opened attempt once. Retries append a new result and keep prior evidence.
        const saved = attempt.evaluatedAt
          ? await tx.sandboxCalibration.create({ data: { ...data, userId, githubUsername: verifiedHandle, localExerciseVersion: calibrationExercise.version } })
          : await tx.sandboxCalibration.update({ where: { id: attempt.id }, data });
        await tx.auditEvent.create({ data: {
          actorId: userId, entityType: "SandboxCalibration", entityId: saved.id,
          action: result.passed ? "SANDBOX_CALIBRATION_PASSED" : "SANDBOX_CALIBRATION_FAILED",
          metadata: { localExerciseVersion: calibrationExercise.version, testsPassed: result.testsPassed, secretsClean: result.secretsClean },
        } });
        return result.passed;
      });
    },
  };
}
