import "server-only";

import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";

const publicFields = { neutralTitle: true, neutralSummary: true, verifiedSkills: true, completedAt: true } as const;
const complete = {
  isRevoked: false, project: { state: "COMPLETED" }, assignmentId: { not: null },
  technicalReviewId: { not: null }, ownerAcceptanceId: { not: null }, mergeCommitSha: { not: null },
} as const satisfies Prisma.ContributionRecordWhereInput;

export function createPortfolioService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>) {
  async function builder() {
    const actor = await resolveUser();
    if (!actor) throw new AuthError(401);
    if (!actor.roles.includes("DEVELOPER")) throw new AuthError(403);
    return actor;
  }

  return {
    async list() {
      const user = await builder();
      return db.contributionRecord.findMany({ where: { ...complete, developerId: user.id },
        orderBy: [{ completedAt: "desc" }, { id: "desc" }], take: 100,
        select: { id: true, ...publicFields, synthetic: true, shareLink: { select: { opaqueToken: true, isActive: true } } } });
    },
    async setShare(id: string, enabled: boolean) {
      const user = await builder();
      return db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
        const owner = await tx.user.findFirst({ where: { id: user.id, isSuspended: false, roles: { some: { role: "DEVELOPER" } } }, select: { id: true } });
        if (!owner) throw new AuthError(403);
        const record = await tx.contributionRecord.findFirst({ where: { ...complete, id, developerId: user.id, synthetic: false },
          select: { shareLink: { select: { isActive: true } } } });
        if (!record) throw new AuthError(403);
        if (Boolean(record.shareLink?.isActive) === enabled) return;
        if (enabled) {
          const values = { opaqueToken: randomBytes(32).toString("base64url"), isActive: true, revokedAt: null };
          await tx.verificationShare.upsert({ where: { contributionId: id }, update: values,
            create: { contributionId: id, publicName: "CivicSpec contributor", ...values } });
        } else {
          await tx.verificationShare.update({ where: { contributionId: id }, data: { isActive: false, revokedAt: new Date() } });
        }
        await tx.auditEvent.create({ data: {
          actorId: user.id, entityType: "ContributionRecord", entityId: id,
          action: enabled ? "CONTRIBUTION_LINK_ENABLED" : "CONTRIBUTION_LINK_REVOKED",
        } });
      });
    },
    async verify(token: string) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      return db.verificationShare.findFirst({
        where: { opaqueToken: token, isActive: true, revokedAt: null, contribution: { ...complete, synthetic: false } },
        select: { publicName: true, showSkills: true, showMilestones: true, contribution: { select: publicFields } },
      });
    },
  };
}
