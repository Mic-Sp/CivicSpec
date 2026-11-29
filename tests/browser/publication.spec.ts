import { randomUUID, createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient, type RoleType } from "@prisma/client";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { hashPassword } from "../../src/server/auth/password";
import { safeProfile } from "../fixtures/publication-data";
test.use({ actionTimeout: 15000 });
const db = new PrismaClient();
const [owner, reviewer, other, builder] = Array.from({ length: 4 }, () => randomUUID());
const users = [owner, reviewer, other, builder];
const [org, submissionId, templateId, sourceId] = Array.from({ length: 4 }, () => randomUUID());
const email = (id: string) => `publish-browser-${id}@civicspec.local`;
const password = "CivicSpecPilot123!";
const path = `/app/review/${submissionId}`;
const immutable = ["SPECIFICATION_APPROVED", "PROJECT_READINESS_SIGNED_OFF", "PROJECT_PUBLISHED", "PROJECT_OWNER_CONFIRMED"];
let requirementId = "";
let publishedId = "";
test.beforeAll(async () => {
  const passwordHash = await hashPassword(password);
  const roles: RoleType[] = ["PROBLEM_OWNER", "REVIEWER", "REVIEWER", "DEVELOPER"];
  for (const [i, id] of users.entries()) await db.user.create({ data: { id, email: email(id), displayName: i ? "Synthetic Publication Reviewer" : "Mara Willow", passwordHash,
    roles: { create: { role: roles[i] } }, preference: { create: { activeRole: roles[i] } } } });
  await db.organization.create({ data: { id: org, legalName: "Cedar Lantern Collective", category: "COMMUNITY_GROUP", noncommercialAttest: true, eligibilityStatus: "VERIFIED", members: { create: { userId: owner } } } });
  await db.repositoryTemplate.create({ data: { id: templateId, slug: `browser-${templateId}`, displayName: "Synthetic checklist template", language: "TypeScript", framework: "Node", githubTemplateRepo: "synthetic-org/checklist-template", templateVersion: "v1" } });
  await db.problemSubmission.create({ data: { id: submissionId, ownerId: owner, organizationId: org, intakeReviewerId: reviewer, title: "Private shift scope", state: "SPECIFICATION_REVIEW", privacyNoticeAckAt: new Date(),
    sourceRecords: { create: { id: sourceId, sequenceNumber: 1, inputMode: "WIZARD", authorRole: "STAKEHOLDER", authorUserId: owner, content: "Keep checked tasks visible after reload." } } } });
  const spec = await db.specification.create({ data: { submissionId, versionNumber: 1, title: "Parent shift scope", plainLanguageSummary: "A checklist for shift changes.", problemStatement: "Tasks are missed.", objective: "Keep completed work visible.", targetUsers: "Volunteers", technicalStack: "TypeScript",
    scopeInclusions: ["Checklist"], scopeExclusions: ["Payments"], technicalConstraints: [], deliverables: ["Shared checklist"], acceptanceCriteria: ["State persists"], testingRequirements: "Test reload.", securityNotes: "No personal records.", documentationReqs: "Write a runbook.", definitionOfDone: "Criteria pass.",
    requirements: { create: { code: "REQ-01", statement: "Keep checked tasks visible after reload.", sources: { create: { sourceRecordId: sourceId } } } } }, include: { requirements: true } });
  requirementId = spec.requirements[0].id;
});
test.afterAll(async () => {
  const projects = await db.project.findMany({ where: { submissionId }, select: { id: true } });
  await db.auditEvent.deleteMany({ where: { entityId: { in: [submissionId, ...projects.map(row => row.id)] }, action: { notIn: immutable } } });
  await db.project.deleteMany({ where: { submissionId } }); await db.problemSubmission.delete({ where: { id: submissionId } });
  await db.organization.delete({ where: { id: org } }); await db.repositoryTemplate.delete({ where: { id: templateId } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  const pairs = [["sign-in-global", "global"], ...users.flatMap(id => [["sign-in-account", email(id)], ["preferences-account", id], ["project-publication", id]])];
  await db.authRateLimit.deleteMany({ where: { key: { in: pairs.map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex")) } } });
  writeFileSync(process.env.CIVICSPEC_GITHUB_FIXTURE_FILE!, JSON.stringify({ repos: [] }));
  await db.$disconnect();
});
async function signIn(page: Page, id: string) {
  await page.goto("/auth"); await page.getByLabel("Email", { exact: true }).fill(email(id)); await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click(); await expect(page).toHaveURL(/\/app$/);
}
async function open(container: Page | Locator, label: string) {
  const summary = container.locator("summary").filter({ hasText: label }).first();
  if (!await summary.locator("..").evaluate(node => (node as HTMLDetailsElement).open)) await summary.click();
}
async function createChild(page: Page, title: string) {
  await open(page, "Create a bounded child micro-project");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create child micro-project", exact: true }) });
  await form.locator(`input[value="${requirementId}"]`).check();
  const values = { title, plainLanguageSummary: "Keep completed work visible to the next shift.", scopeInclusions: "A small shared checklist", scopeExclusions: "Payments and personal records", deliverables: "A checklist with saved state", acceptanceCriteria: "Checked tasks persist after reload",
    technicalStack: "TypeScript", testingRequirements: "Test save, reload, and keyboard operation.", securityNotes: "Low-risk workflow; no personal records.", documentationReqs: "Write setup and handoff notes.", definitionOfDone: "All criteria pass.", category: "Workflow", requiredSkills: "TypeScript", maintenanceOwner: "The intake coordinator", deploymentPlan: "Use an approved local setup and hosting plan.", handoffTerms: "Transfer documentation; responsibility ends at completion without an added defect window." };
  for (const [key, value] of Object.entries(values)) await form.locator(`[name="${key}"]`).fill(value);
  await form.locator('[name="templateId"]').selectOption(templateId); await form.locator('[name="estimatedHoursMin"]').fill("4"); await form.locator('[name="estimatedHoursMax"]').fill("8");
  await form.getByRole("button", { name: "Create child micro-project", exact: true }).click();
  const card = page.locator(".publication-child").filter({ has: page.getByRole("heading", { name: new RegExp(`CS-.*${title}`) }) });
  await expect(card).toBeVisible(); return card;
}
async function anonymous(card: Locator) {
  const form = card.getByRole("button", { name: "Validate and save anonymous profile" }).locator("..");
  for (const [key, value] of Object.entries(safeProfile)) {
    const field = form.locator(`[name="${key}"]`);
    if (await field.getAttribute("type") !== "hidden") await field.fill(Array.isArray(value) ? value.join("\n") : String(value));
  }
  return form;
}
test("reviewer decomposes, blocks PII and incomplete readiness, obtains owner confirmation, and publishes phased routing", async ({ page, browser }) => {
  test.slow(); await signIn(page, reviewer); await page.goto(path);
  const card = await createChild(page, "Small shift checklist");
  publishedId = (await card.getAttribute("id"))!.slice("child-".length);
  const project = await db.project.findUniqueOrThrow({ where: { id: publishedId } });
  writeFileSync(process.env.CIVICSPEC_GITHUB_FIXTURE_FILE!, JSON.stringify({ repos: [{ name: `${project.opaqueSlug.toLowerCase()}-workspace`, owner: "synthetic-org", templateRepo: "synthetic-org/checklist-template", templateVersion: "v1", license: "MIT", githubId: Date.now() }] }));
  await open(card, "Publish with sequential routing");
  const publish = card.getByRole("button", { name: "Publish child project", exact: true }).locator("..");
  await publish.locator('[name="missionHours"]').fill("24"); await publish.locator('[name="partnerHours"]').fill("48"); await publish.locator('[name="rationale"]').fill("Explicit reviewed pilot routing policy.");
  await publish.getByRole("button", { name: "Publish child project", exact: true }).click();
  await expect(publish.getByRole("alert")).toContainText("Publication blocked");
  const profile = await anonymous(card);
  for (const [leak, reason] of [["Cedar Lantern Collective", "known stakeholder"], [email(owner), "email or contact"], ["123 Maple Street", "street address"]]) {
    await profile.locator('[name="sanitizedProblem"]').fill(leak); await profile.getByRole("button", { name: "Validate and save anonymous profile" }).click();
    await expect(profile.getByRole("alert")).toContainText("Identity leak blocked");
    await expect(profile.getByRole("alert")).toContainText(reason);
    await expect(profile.locator('[name="publicTitle"]')).toHaveValue(safeProfile.publicTitle);
    expect((await db.project.findUniqueOrThrow({ where: { id: publishedId } })).state).not.toBe("PUBLISHED");
  }
  await profile.locator('[name="sanitizedProblem"]').fill(safeProfile.sanitizedProblem); await profile.getByRole("button", { name: "Validate and save anonymous profile" }).click();
  await expect(card.getByRole("heading", { name: "Saved anonymous preview" })).toBeVisible();
  await card.getByRole("checkbox", { name: /I reviewed semantic source support/ }).check();
  await card.getByLabel("Technical approval rationale").fill("Reviewed source semantics, bounded scope, and risk suitability.");
  await card.getByRole("button", { name: "Approve child specification" }).click();
  await expect(card).toContainText("Waiting for the owner to confirm this exact revision.");
  const ownerContext = await browser.newContext();
  try {
    const ownerPage = await ownerContext.newPage(); await signIn(ownerPage, owner);
    const alerts = ownerPage.getByRole("region", { name: "Actions needing attention" });
    await alerts.getByRole("link", { name: "Confirm child specification", exact: true }).click();
    await expect(ownerPage).toHaveURL(`/app/projects/${publishedId}/confirm`);
    await ownerPage.getByRole("checkbox", { name: /I confirm this exact scope/ }).check();
    await ownerPage.getByRole("button", { name: "Confirm this specification and terms" }).click();
    await expect(ownerPage.getByRole("status").filter({ hasText: "You confirmed specification version 1" })).toBeVisible();
    expect(await ownerPage.locator("main").innerText()).not.toMatch(/MISSION_PRIORITY|PARTNER_PRIORITY|priority eligibility|githubRepo|partnerReferrals/);
  } finally { await ownerContext.close(); }
  await page.reload(); await open(card, "Verify private repository controls");
  await card.getByRole("button", { name: "Verify repository controls", exact: true }).click();
  await expect(card).toContainText("Last verified");
  await open(card, "Mandatory readiness checklist");
  const ready = card.getByRole("button", { name: "Sign off readiness" }).locator("..");
  for (const checkbox of await ready.getByRole("checkbox").all()) await checkbox.check();
  for (const field of await ready.locator("textarea").all()) await field.fill("Reviewed evidence; the synthetic reviewer has explicitly reserved capacity.");
  await ready.getByRole("button", { name: "Sign off readiness" }).click();
  await expect(card).toContainText("Readiness signed for project revision");
  await open(card, "Publish with sequential routing");
  await publish.locator('[name="missionHours"]').fill("24"); await publish.locator('[name="partnerHours"]').fill("48"); await publish.locator('[name="rationale"]').fill("Explicit reviewed pilot routing policy.");
  await publish.getByRole("button", { name: "Publish child project", exact: true }).click();
  await expect(card.locator(":scope > .owner-status")).toHaveText("Published");
  const saved = await db.project.findUniqueOrThrow({ where: { id: publishedId }, include: { routingPolicy: true } });
  expect(saved.routingPolicy!.partnerWindowOpens.getTime() - saved.routingPolicy!.missionWindowOpens.getTime()).toBe(24 * 3600000);
  expect(saved.routingPolicy!.generalWindowOpens.getTime() - saved.routingPolicy!.partnerWindowOpens.getTime()).toBe(48 * 3600000);
  expect(await db.auditEvent.count({ where: { entityId: publishedId, action: "PROJECT_PUBLISHED" } })).toBe(1);
});
test("decomposition, anonymous editing, and readiness forms reflow and pass Light/Dark accessibility", async ({ page }) => {
  test.slow(); await signIn(page, reviewer); await page.goto(path); const card = await createChild(page, "Accessible draft checklist");
  for (const detail of await card.locator("details").all()) await detail.evaluate(node => { (node as HTMLDetailsElement).open = true; });
  const field = card.getByLabel("Anonymous title", { exact: true }); await field.fill("Unsaved anonymous draft"); await field.focus(); await page.keyboard.press("Tab");
  await expect(card.getByLabel("Anonymous problem", { exact: true })).toBeFocused();
  for (const theme of ["Light", "Dark"]) {
    await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check(); await expect(field).toHaveValue("Unsaved anonymous draft");
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const control of await card.locator("a, button, select, textarea, summary, label.terms-choice, input[type=number]").all()) if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
    }
  }
});
test("builders and unrelated reviewers cannot open restricted decomposition or owner confirmation", async ({ page }) => {
  for (const id of [builder, other]) {
    await signIn(page, id); await page.goto(path); await expect(page.getByRole("heading", { name: /could not be found/i })).toBeVisible();
    await page.goto(`/app/projects/${publishedId || randomUUID()}/confirm`); await expect(page.getByRole("heading", { name: /could not be found/i })).toBeVisible();
    expect(await page.content()).not.toMatch(/Cedar Lantern|Mara Willow|Private shift scope/);
    await page.goto("/app");
    await page.getByRole("banner").getByRole("button", { name: "Sign out", exact: true }).click();
  }
});
