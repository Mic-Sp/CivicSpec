import assert from "node:assert/strict";
import { test } from "node:test";
import { builderRoutingTier, isProjectSlug, openClaimWindow } from "../../src/server/routing/access";

test("routing picks the highest verified cohort and filters by its server-time boundary", () => {
  const now = new Date("2026-12-01T18:00:00Z");
  for (const [mission, partner, tier, field] of [
    [true, true, "MISSION_PRIORITY", "missionWindowOpens"],
    [true, false, "MISSION_PRIORITY", "missionWindowOpens"],
    [false, true, "PARTNER_PRIORITY", "partnerWindowOpens"],
    [false, false, "GENERAL_ACCESS", "generalWindowOpens"],
  ] as const) {
    assert.equal(builderRoutingTier(mission, partner), tier);
    assert.deepEqual(openClaimWindow(tier, now), { requiresApplication: false, [field]: { lte: now } });
  }
});

test("opportunity references accept only bounded neutral slugs", () => {
  for (const value of ["CS-001", "CS-1234"]) assert.ok(isProjectSlug(value));
  for (const value of [null, "CS-1", "CS-001/../002", "cs-001", ["CS-001"], "CS-" + "1".repeat(40)]) {
    assert.equal(isProjectSlug(value), false);
  }
});
