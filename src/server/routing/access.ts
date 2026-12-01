import "server-only";

import type { Prisma, RoutingTier } from "@prisma/client";

export function builderRoutingTier(missionEligible: boolean, verifiedReferral: boolean): RoutingTier {
  if (missionEligible) return "MISSION_PRIORITY";
  return verifiedReferral ? "PARTNER_PRIORITY" : "GENERAL_ACCESS";
}

const windowOpens = {
  MISSION_PRIORITY: "missionWindowOpens",
  PARTNER_PRIORITY: "partnerWindowOpens",
  GENERAL_ACCESS: "generalWindowOpens",
} as const satisfies Record<RoutingTier, keyof Prisma.RoutingPolicyWhereInput>;

export function openClaimWindow(tier: RoutingTier, now: Date): Prisma.RoutingPolicyWhereInput {
  return { requiresApplication: false, [windowOpens[tier]]: { lte: now } };
}

export function isProjectSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && /^CS-\d{3,}$/.test(value);
}
