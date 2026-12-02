import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";
import { activeAssignmentStatuses } from "@/lib/builder";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";
import { releaseAssignment } from "@/server/routing/release";
import {
  accountSearch, checkRoleChange, entityId, GovernanceError, priorityChange, referralChange,
  requireAdminActor, roleChange, reportStatus,
} from "./policy";

const account = {
  id: true, email: true, displayName: true, createdAt: true, isSuspended: true,
  roles: { orderBy: { role: "asc" }, select: { role: true } },
} as const satisfies Prisma.UserSelect;

const priority = {
  status: true, verifiedAt: true, revokedAt: true, updatedAt: true,
} as const satisfies Prisma.PriorityEligibilitySelect;
const referral = {
  id: true, status: true, partnerOrgName: true, cohortLabel: true, consentRecorded: true,
  verifiedAt: true, updatedAt: true,
} as const satisfies Prisma.PartnerReferralSelect;
const accountPageSize = 20;
const checkedId = (value: string) => {
  if (!entityId.safeParse(value).success) throw new GovernanceError("The selected record is unavailable.");
  return value;
};

async function currentAdmin(tx: Prisma.TransactionClient, id: string) {
  if (!await tx.user.findFirst({
    where: { id, isSuspended: false, roles: { some: { role: "ADMIN" } } }, select: { id: true },
  })) throw new AuthError(403);
}

export function createAdminService(db: PrismaClient, resolveUser: () => Promise<AuthUser | null>, now = () => new Date()) {
  async function read<T>(query: (tx: Prisma.TransactionClient, actor: AuthUser) => Promise<T>) {
    const actor = requireAdminActor(await resolveUser());
    return db.$transaction(async tx => {
      await currentAdmin(tx, actor.id);
      return query(tx, actor);
    }, { isolationLevel: "RepeatableRead" });
  }

  async function change<T>(actor: AuthUser, target: string, write: (tx: Prisma.TransactionClient) => Promise<T>) {
    const id = checkedId(target);
    return db.$transaction(async tx => {
      // The same user lock guards live claims and other builder mutations.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id IN (${actor.id}, ${id}) ORDER BY id FOR UPDATE
      `;
      await currentAdmin(tx, actor.id);
      if (!locked.some(row => row.id === id)) throw new GovernanceError("The selected account is unavailable.");
      return write(tx);
    });
  }

  return {
    read,

    async listUsers(search: string, page: number) {
      return read(async tx => {
        const parsed = accountSearch.safeParse(search);
        if (!parsed.success) throw new GovernanceError("Enter one short account search.");
        const needle: Prisma.StringFilter = { contains: parsed.data.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" };
        const rows = await tx.user.findMany({
          where: parsed.data ? { OR: [{ email: needle }, { displayName: needle }, { id: parsed.data }] } : {},
          select: account, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * accountPageSize, take: accountPageSize + 1,
        });
        return { users: rows.slice(0, accountPageSize), hasNext: rows.length > accountPageSize };
      });
    },

    async getUser(userId: string) {
      return read(async tx => {
        if (!entityId.safeParse(userId).success) return null;
        return tx.user.findUnique({ where: { id: userId }, select: {
          ...account,
          priorityEligibility: { select: priority },
          partnerReferrals: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: referral },
        } });
      });
    },

    async setRole(userId: string, input: unknown) {
      const actor = requireAdminActor(await resolveUser());
      const parsed = roleChange.safeParse(input);
      if (!parsed.success) throw new GovernanceError("Choose a valid role and action.");
      const { role, grant } = parsed.data;
      checkRoleChange(actor.id, userId, role, grant);
      return change(actor, userId, async tx => {
        const where = { userId_role: { userId, role } };
        const current = await tx.userRole.findUnique({ where, select: { id: true } });
        if (Boolean(current) === grant) return { changed: false, released: [] as string[] };
        const released: string[] = [];
        if (grant) {
          await tx.userRole.create({ data: { userId, role, grantedBy: actor.id, grantedAt: now() } });
        } else {
          if (role === "DEVELOPER") {
            const assignments = await tx.projectAssignment.findMany({
              where: { developerId: userId, status: { in: activeAssignmentStatuses } }, select: { id: true },
            });
            for (const { id } of assignments) {
              await releaseAssignment(tx, { assignmentId: id, userId, actorId: actor.id, at: now(), byAdmin: true });
              released.push(id);
            }
          }
          await tx.userRole.delete({ where });
          await tx.userPreference.updateMany({ where: { userId, activeRole: role }, data: { activeRole: null } });
        }
        await tx.auditEvent.create({ data: {
          actorId: actor.id, entityType: "User", entityId: userId, action: grant ? "PLATFORM_ROLE_GRANTED" : "PLATFORM_ROLE_REVOKED",
          rationale: "Administrator updated platform access.", metadata: { role },
        } });
        return { changed: true, released };
      });
    },

    async setPriority(userId: string, input: unknown) {
      const actor = requireAdminActor(await resolveUser());
      const parsed = priorityChange.safeParse(input);
      if (!parsed.success) throw new GovernanceError("Choose a valid priority eligibility status.");
      const { status, revision } = parsed.data;
      return change(actor, userId, async tx => {
        const current = await tx.priorityEligibility.findUnique({ where: { userId }, select: priority });
        if (current?.status === status) return false;
        if ((current ? String(current.updatedAt.getTime()) : "new") !== revision) {
          throw new GovernanceError("This eligibility record changed. Reload the account and try again.");
        }
        const at = now();
        const data = {
          status, verifiedById: status === "VERIFIED" ? actor.id : null,
          verifiedAt: status === "VERIFIED" ? at : null,
          revokedAt: status === "VERIFIED" ? null : current?.status === "VERIFIED" ? at : current?.revokedAt ?? null,
          updatedAt: new Date(Math.max(at.getTime(), (current?.updatedAt.getTime() ?? 0) + 1)),
        };
        await tx.priorityEligibility.upsert({ where: { userId }, update: data, create: { userId, ...data } });
        await tx.auditEvent.create({ data: {
          actorId: actor.id, entityType: "User", entityId: userId, action: "PRIORITY_ELIGIBILITY_CHANGED",
          rationale: "Administrator recorded a priority eligibility decision.", metadata: { previousStatus: current?.status ?? null, status },
        } });
        return true;
      });
    },

    async setReferral(userId: string, input: unknown) {
      const actor = requireAdminActor(await resolveUser());
      const parsed = referralChange.safeParse(input);
      if (!parsed.success) throw new GovernanceError("Enter a partner name and record the builder’s consent before verifying.");
      const { id, revision, status, consent } = parsed.data;
      const partnerOrgName = parsed.data.partner;
      const cohortLabel = parsed.data.cohort || null;
      return change(actor, userId, async tx => {
        const matches = await tx.partnerReferral.findMany({ where: { userId }, select: referral });
        const current = id ? matches.find(row => row.id === id) : undefined;
        if ((id && !current) || (current ? String(current.updatedAt.getTime()) : "new") !== revision) {
          throw new GovernanceError("This referral changed. Reload the account and try again.");
        }
        const samePartner = (row: typeof matches[number]) => row.partnerOrgName.toLowerCase() === partnerOrgName.toLowerCase()
          && (row.cohortLabel?.toLowerCase() ?? null) === (cohortLabel?.toLowerCase() ?? null);
        if (matches.some(row => row.id !== id && samePartner(row))) {
          throw new GovernanceError("This partner and cohort already have a referral for this account.");
        }
        if (current?.status === status && current.partnerOrgName === partnerOrgName
          && current.cohortLabel === cohortLabel && current.consentRecorded === consent) return false;
        const at = now();
        const data = {
          status, partnerOrgName, cohortLabel, consentRecorded: consent,
          verifiedById: status === "VERIFIED" ? actor.id : null,
          verifiedAt: status === "VERIFIED" ? at : null,
          updatedAt: new Date(Math.max(at.getTime(), (current?.updatedAt.getTime() ?? 0) + 1)),
        };
        const saved = current ? await tx.partnerReferral.update({ where: { id: current.id }, data, select: { id: true } })
          : await tx.partnerReferral.create({ data: { userId, ...data }, select: { id: true } });
        await tx.auditEvent.create({ data: {
          actorId: actor.id, entityType: "PartnerReferral", entityId: saved.id, action: "PARTNER_REFERRAL_CHANGED",
          rationale: "Administrator recorded a partner referral decision.",
          metadata: { previousStatus: current?.status ?? null, status, consentRecorded: consent },
        } });
        return true;
      });
    },

    async setReportStatus(id: string, status: unknown) {
      const actor = requireAdminActor(await resolveUser());
      const parsed = reportStatus.safeParse(status);
      if (!parsed.success) throw new GovernanceError("Choose a valid report status.");
      return change(actor, actor.id, async tx => {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "SafetyReport" WHERE id = ${checkedId(id)} FOR UPDATE`;
        if (!rows.length) throw new GovernanceError("This report is unavailable.");
        const current = await tx.safetyReport.findUniqueOrThrow({ where: { id }, select: { status: true } });
        if (current.status === parsed.data) return false;
        await tx.safetyReport.update({ where: { id }, data: { status: parsed.data } });
        await tx.auditEvent.create({ data: {
          actorId: actor.id, entityType: "SafetyReport", entityId: id, action: "SAFETY_REPORT_STATUS_CHANGED",
          rationale: "Administrator updated the report status.", metadata: { previousStatus: current.status, status: parsed.data },
        } });
        return true;
      });
    },
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
