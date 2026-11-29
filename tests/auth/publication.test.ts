import assert from "node:assert/strict";
import { test } from "node:test";
import { anonymousDto, scanAnonymous } from "../../src/server/publication/anonymization";
import { publicationWindows } from "../../src/server/routing/publication";
import { createGitHubPublicationVerifier, verifySecurityWorkflow } from "../../src/server/github/publication-verifier";
import { anonymousSchema, publishSchema, signoffSchema } from "../../src/server/publication/validation";
import { safeProfile } from "../fixtures/publication";
const identity = { names: ["Mara Willow", "Cedar Lantern Collective"], contacts: ["mara@cedarlantern.org", "https://cedarlantern.org"], registration: ["12-3456789"] };

test("anonymous profiles reject known identities across every text field and Unicode variants", () => {
  assert.deepEqual(scanAnonymous(safeProfile, identity), []);
  for (const value of ["Cedar Lantern Collective", "Cedar-Lantern", "Mara Willow", "mara@cedarlantern.org", "12 3456789", "Cеdar Lantern", "CЕdar Lantern", "Mara\u200bWillow"]) {
    for (const key of ["publicTitle", "sanitizedProblem", "sanitizedObjective", "sanitizedScope", "sanitizedCriteria", "communityImpact", "dependenciesSummary", "technicalStack", "publicCategory"] as const) {
      assert.ok(scanAnonymous({ ...safeProfile, [key]: value }, identity).length, `${key}: ${value}`);
    }
    assert.ok(scanAnonymous({ ...safeProfile, publicSkills: [value] }, identity).length);
  }
});
test("identity gate blocks common contact details, addresses, credentials, encoded text, and handles", () => {
  for (const value of ["other@example.org", "other [at] example [dot] org", "+1 (312) 555-0199", "123 Maple Street", "PO Box 123", "https://example.invalid", "www.example.invalid", "someone.org", "@octocat", "123-45-6789", "password: secret", "<a>hidden</a>", "Jane&#32;Smith", "%4Aane", "41.12345, -87.12345"]) {
    assert.ok(scanAnonymous({ ...safeProfile, sanitizedProblem: value }, identity).length, value);
  }
});
test("anonymous DTO excludes private relations and validator rejects metadata/actor overrides", () => {
  const value = { ...safeProfile, priorityEligibility: "PRIVATE", partnerReferral: "PRIVATE", ownerId: "PRIVATE", githubRepoName: "PRIVATE" };
  assert.deepEqual(anonymousDto(value), safeProfile);
  assert.equal(anonymousSchema.safeParse(value).success, false);
  assert.equal(signoffSchema.safeParse({ version: 1, checks: {}, evidence: {} }).success, false);
  assert.equal(publishSchema.safeParse({ version: 1, missionHours: 0, partnerHours: 24, rationale: "policy" }).success, false);
});
test("routing windows are strictly sequential, server anchored, and require explicit positive durations", () => {
  const now = new Date("2026-11-28T12:00:00Z"); const windows = publicationWindows(now, 24, 48);
  assert.equal(windows.missionWindowOpens.toISOString(), now.toISOString());
  assert.equal(windows.partnerWindowOpens.toISOString(), "2026-11-29T12:00:00.000Z");
  assert.equal(windows.generalWindowOpens.toISOString(), "2026-12-01T12:00:00.000Z");
  for (const number of [0, -1, 0.5, 721, NaN]) assert.throws(() => publicationWindows(now, number, 24));
});
const workflow = `on: [pull_request]\npermissions:\n  contents: read\njobs:\n  checks:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@${"d".repeat(40)}\n      - uses: gitleaks/gitleaks-action@${"e".repeat(40)}\n      - run: npm test\n`;
test("repository workflow gate rejects elevated, optional, unpinned, and absent security controls", () => {
  assert.doesNotThrow(() => verifySecurityWorkflow(workflow));
  for (const invalid of [workflow.replace("pull_request", "pull_request_target"), workflow.replace("contents: read", "contents: write"), workflow.replace("- run: npm test", "- run: echo done"), workflow.replace("gitleaks/gitleaks-action", "other/optional"), workflow.replace("d".repeat(40), "main"), workflow.replace("- run: npm test", "- run: echo npm test"), workflow.replace("- run: npm test", "- run: npm test --if-present"), workflow.replace("on: [pull_request]", "on:\n  pull_request:\n    paths: [docs/**]"), workflow.replace("runs-on:", "continue-on-error: true\n    runs-on:")]) assert.throws(() => verifySecurityWorkflow(invalid));
});
test("repository verification fails closed without credentials and never calls GitHub", async () => {
  let called = false;
  const verifier = createGitHubPublicationVerifier({ organization: "synthetic-org", maintainers: [], fetch: async () => { called = true; throw new Error("Must not call"); } });
  await assert.rejects(verifier.verify({ slug: "CS-002", templateRepo: "synthetic-org/template", templateVersion: "v1", licenseSpdx: "MIT" }), /not configured/);
  assert.equal(called, false);
});
