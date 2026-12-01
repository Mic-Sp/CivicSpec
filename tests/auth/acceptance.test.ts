import assert from "node:assert/strict";
import { test } from "node:test";
import { defectWindowEnd, isVerifiedSubmission, ownerSummarySchema, reviewInputSchema, technicalScope } from "../../src/server/acceptance/policy";

test("approval eligibility pins both passing check suites to the submitted, open, non-draft head", () => {
  const head = "a".repeat(40);
  const proof = { headSha: head, verifiedHeadSha: head, submittedHeadSha: head, state: "OPEN", isDraft: false,
    gitleaksPassed: true, ciChecksPassed: true, gitleaksStatus: "PASSED", ciStatus: "PASSED" } as const;
  assert.equal(isVerifiedSubmission(proof, head), true);
  for (const change of [{ verifiedHeadSha: "b".repeat(40) }, { submittedHeadSha: null }, { isDraft: true }, { state: "CLOSED" }, { ciStatus: "FAILED" as const }]) {
    assert.equal(isVerifiedSubmission({ ...proof, ...change }, head), false);
  }
  assert.equal(isVerifiedSubmission(proof, "b".repeat(40)), false);
});

test("owner evidence is plain and complete, and the defect window is exactly fourteen calendar days", () => {
  const evidence = { whatBuilt: "A checklist tracks the next pickup.", howToReview: "Check an item and reopen the list.", criteria: ["The item stays checked."] };
  assert.ok(ownerSummarySchema.safeParse(evidence).success);
  assert.equal(ownerSummarySchema.safeParse({ ...evidence, criteria: [] }).success, false);
  assert.equal(ownerSummarySchema.safeParse({ ...evidence, howToReview: "Open https://github.com/sensitive/repo" }).success, false);
  assert.equal(ownerSummarySchema.safeParse({ ...evidence, howToReview: "token=private" }).success, false);
  assert.equal(reviewInputSchema.safeParse({ decision: "CHANGES", criterion: 1, rationale: "The checkbox clears.", nextStep: "" }).success, false);
  assert.deepEqual(technicalScope("builder", true).assignments, { none: { developerId: "builder" } });
  const completed = new Date("2026-12-01T18:03:00Z");
  assert.equal(defectWindowEnd(completed, false), null);
  assert.equal(defectWindowEnd(completed, true)?.toISOString(), "2026-12-15T18:03:00.000Z");
});
