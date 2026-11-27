import assert from "node:assert/strict";
import { test } from "node:test";
import { hasIntakeReviewRole, ownerCanEditDiscovery, type ReviewDraftInput } from "../../src/lib/intake-review";
import { clarificationSchema, draftSchema, eligibilityDecisionSchema, mayVerifyEligibility } from "../../src/server/review/validation";

const draft: ReviewDraftInput = {
  version: 2, title: "Volunteer checklist", plainLanguageSummary: "A checklist for the next shift.",
  problemStatement: "", objective: "", targetUsers: "", technicalStack: "TypeScript",
  testingRequirements: "", securityNotes: "", documentationReqs: "", definitionOfDone: "",
  scopeInclusions: ["One shift"], scopeExclusions: ["Payments"], acceptanceCriteria: ["Checked items appear in the handoff"],
  technicalConstraints: [], deliverables: [], templateId: null,
  requirements: [{ origin: "SOURCE", statement: "Save checklist state", sourceIds: ["source-a"], rationale: "" }],
};

test("only reviewer or admin roles grant intake review and clarification restores owner editing", () => {
  assert.equal(hasIntakeReviewRole(["REVIEWER"]), true);
  assert.equal(hasIntakeReviewRole(["ADMIN", "DEVELOPER"]), true);
  assert.equal(hasIntakeReviewRole(["DEVELOPER", "PROBLEM_OWNER"]), false);
  assert.equal(hasIntakeReviewRole([]), false);
  assert.equal(ownerCanEditDiscovery("CLARIFICATION_REQUIRED"), true);
  assert.equal(ownerCanEditDiscovery("SPECIFICATION_REVIEW"), false);
});

test("draft validation requires evidence or an explicit constraint rationale per requirement", () => {
  assert.ok(draftSchema.safeParse(draft).success);
  const requirement = draft.requirements[0];
  for (const replacement of [
    { ...requirement, sourceIds: [] }, { ...requirement, sourceIds: ["same", "same"] },
    { ...requirement, origin: "REVIEWER" }, { ...requirement, origin: "SYSTEM", sourceIds: [], rationale: " " },
    { ...requirement, status: "CONFIRMED" },
  ]) assert.equal(draftSchema.safeParse({ ...draft, requirements: [replacement] }).success, false);
  assert.ok(draftSchema.safeParse({ ...draft, requirements: [
    { statement: "Keyboard operable", origin: "SYSTEM", sourceIds: [], rationale: "Meet accessibility requirements." },
  ] }).success);
  assert.equal(draftSchema.safeParse({ ...draft, acceptanceCriteria: [] }).success, false);
  assert.equal(draftSchema.safeParse({ ...draft, isActiveApproved: true }).success, false);
  assert.equal(draftSchema.safeParse({ ...draft, projectId: "child" }).success, false);
});

test("eligibility verifies only attested noncommercial categories and requires rationale", () => {
  for (const category of ["NONPROFIT_501C3", "COMMUNITY_GROUP", "INDIVIDUAL_NONCOMMERCIAL"]) {
    assert.equal(mayVerifyEligibility(category, true), true);
    assert.equal(mayVerifyEligibility(category, false), false);
  }
  assert.equal(mayVerifyEligibility("COMMERCIAL_DEFERRED", true), false);
  assert.equal(mayVerifyEligibility("UNKNOWN", true), false);
  const outcome = { revision: "2026-11-25T00:00:00.000Z", decision: "VERIFIED", notes: "Verified public registry." };
  assert.ok(eligibilityDecisionSchema.safeParse(outcome).success);
  assert.equal(eligibilityDecisionSchema.safeParse({ ...outcome, notes: " " }).success, false);
  assert.equal(eligibilityDecisionSchema.safeParse({ ...outcome, verifiedById: "forged" }).success, false);
  assert.equal(clarificationSchema.safeParse({ version: 2, feedback: " " }).success, false);
});
