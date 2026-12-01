import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { claimFixture } from "./claims";

export async function acceptanceFixture(db: PrismaClient, passwordHash?: string) {
  const fixture = await claimFixture(db, passwordHash);
  const reviewerId = `verification_reviewer_${randomUUID()}`;
  const reviewer = await db.user.create({ data: {
    id: reviewerId, email: `${reviewerId}@civicspec.local`, displayName: "Synthetic technical reviewer",
    passwordHash, roles: { create: { role: "REVIEWER" } },
  }, select: { id: true } });
  const projects: string[] = [];
  const project = async () => {
    const at = Date.now();
    const row = await fixture.project({
      missionWindowOpens: new Date(at - 3000), partnerWindowOpens: new Date(at - 2000), generalWindowOpens: new Date(at - 1000),
    }, true);
    projects.push(row.id);
    await db.specification.updateMany({ where: { projectId: row.id }, data: {
      title: "Shift checklist", techApprovedById: reviewer.id, acceptanceCriteria: ["Checked tasks remain checked after reload."],
    } });
    return row;
  };
  const cleanup = async () => {
    await db.contributionRecord.deleteMany({ where: { projectId: { in: projects } } });
    await fixture.cleanup();
    await db.user.deleteMany({ where: { id: reviewer.id } });
  };
  return { ids: { ...fixture.ids, reviewer: reviewer.id }, project, cleanup };
}
