import "server-only";

import { RoleType, SafetyReportCategory, SafetyReportStatus, VerificationStatus } from "@prisma/client";
import { z } from "zod";
import { AuthError } from "@/server/auth/errors";
import type { AuthUser } from "@/server/auth/user";

export class GovernanceError extends Error {}

export function requireAdminActor(user: AuthUser | null) {
  if (!user || !user.roles.includes("ADMIN")) throw new AuthError(user ? 403 : 401);
  return user;
}

export function checkRoleChange(actorId: string, userId: string, role: RoleType, grant: boolean) {
  if (actorId === userId && role === "ADMIN" && !grant) {
    throw new GovernanceError("You cannot remove your own Administrator role.");
  }
}

export const entityId = z.string().regex(/^[a-z0-9_-]{1,128}$/i);
const revision = z.string().regex(/^(?:new|\d{1,15})$/);
const shortText = (max: number) => z.string().trim().max(max).refine(text => !/[\p{Cc}\p{Cf}]/u.test(text));
export const accountSearch = shortText(100);
export const roleChange = z.strictObject({ role: z.enum(RoleType), grant: z.boolean() });
export const priorityChange = z.strictObject({ revision, status: z.enum(VerificationStatus) });
export const referralChange = z.strictObject({
  id: entityId.optional(), revision, status: z.enum(VerificationStatus),
  partner: shortText(100).pipe(z.string().min(1)), cohort: shortText(100), consent: z.boolean(),
}).refine(value => value.status !== "VERIFIED" || value.consent, {
  message: "Record the builder’s consent before verifying the referral.",
});
export const reportInput = z.strictObject({
  category: z.enum(SafetyReportCategory),
  details: z.string().trim().min(1).max(2000).refine(text => !/\p{Cc}/u.test(text.replace(/[\r\n\t]/g, ""))),
});
export const reportStatus = z.enum(SafetyReportStatus);

export type AdminParams = Record<string, string | string[] | undefined>;
export function adminPage(value: AdminParams[string]) {
  return typeof value === "string" && /^\d{1,5}$/.test(value) ? Math.max(1, Number(value)) : 1;
}

function utcDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return null;
  const at = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === value ? at : null;
}

export function parseAuditFilters(params: AdminParams) {
  const schema = z.object({
    action: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).or(z.literal("")).default(""),
    actor: shortText(254).default(""),
    entity: entityId.or(z.literal("")).default(""),
    from: z.string().max(10).default(""),
    to: z.string().max(10).default(""),
  });
  const parsed = schema.safeParse(params);
  if (!parsed.success) return { error: "Use one valid value per audit filter." } as const;
  const { from, to } = parsed.data;
  const start = from ? utcDay(from) : null;
  const end = to ? utcDay(to) : null;
  if ((from && !start) || (to && !end) || (start && end && start > end)) {
    return { error: "Enter a valid date range in UTC." } as const;
  }
  return {
    values: parsed.data,
    start,
    endExclusive: end ? new Date(end.getTime() + 86_400_000) : null,
    page: adminPage(params.page),
  } as const;
}
