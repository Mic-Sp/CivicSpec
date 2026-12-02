import "server-only";

import type { PrismaClient } from "@prisma/client";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { GovernanceError, reportInput } from "./policy";

export async function submitSafetyReport(db: PrismaClient, actor: AuthUser | null, input: unknown) {
  if (!actor) throw new AuthError(401);
  if (!actor.roles.length) throw new AuthError(403);
  const parsed = reportInput.safeParse(input);
  if (!parsed.success) throw new GovernanceError("Choose a category and describe the concern in up to 2,000 characters.");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id} FOR UPDATE`;
    const participant = await tx.user.findFirst({
      where: { id: actor.id, isSuspended: false, roles: { some: {} } }, select: { id: true },
    });
    if (!participant) throw new AuthError(403);
    const report = await tx.safetyReport.create({
      data: { reporterId: actor.id, ...parsed.data }, select: { id: true },
    });
    await tx.auditEvent.create({ data: {
      actorId: actor.id, action: "SAFETY_REPORT_RECEIVED", entityType: "SafetyReport", entityId: report.id,
      rationale: "A participant filed a private safety report.",
    } });
    return report.id;
  });
}
