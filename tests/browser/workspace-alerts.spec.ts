import { randomUUID, createHmac } from "node:crypto";
import { PrismaClient, type RoleType } from "@prisma/client";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { questions } from "../../src/lib/discovery";
import { hashPassword } from "../../src/server/auth/password";

const db = new PrismaClient();
const users: string[] = Array.from({ length: 4 }, () => randomUUID());
const [author, member, reviewer, outsider] = users;
const [org, externalOrg, submissionId, queueId] = Array.from({ length: 4 }, () => randomUUID());
const roles: RoleType[][] = [["PROBLEM_OWNER"], ["PROBLEM_OWNER", "REVIEWER", "ADMIN"], ["REVIEWER"], ["PROBLEM_OWNER"]];
const email = (id: string) => `alert-regression-${id}@civicspec.local`;
const password = "CivicSpecPilot123!";
const title = "Website organization alert regression";
const feedback = "Which pages should this Website include?";
const path = `/app/submissions/${submissionId}#clarification-response`;

test.beforeAll(async () => {
  const passwordHash = await hashPassword(password);
  for (const [i, id] of users.entries()) await db.user.create({ data: {
    id, email: email(id), displayName: "Synthetic Alert Regression", passwordHash,
    roles: { create: roles[i].map(role => ({ role })) }, preference: { create: { activeRole: roles[i][0] } },
  } });
  for (const [id, userId] of [[org, member], [externalOrg, outsider]]) await db.organization.create({ data: {
    id, legalName: "Synthetic Alert Regression Organization", category: "COMMUNITY_GROUP", eligibilityStatus: "VERIFIED",
    noncommercialAttest: true, members: { create: { userId } },
  } });
  for (const id of [submissionId, queueId]) await db.problemSubmission.create({ data: {
    id, title: id === submissionId ? title : "Synthetic active specification review", ownerId: id === submissionId ? author : outsider,
    organizationId: id === submissionId ? org : externalOrg, privacyNoticeAckAt: new Date(),
    state: id === submissionId ? "SUBMITTED" : "SPECIFICATION_REVIEW", intakeReviewerId: id === submissionId ? reviewer : null,
    sourceRecords: { create: questions.map((question, i) => ({ sequenceNumber: i + 1, authorRole: "STAKEHOLDER", authorUserId: author,
      questionKey: question.key, questionText: question.text, inputMode: "WIZARD", content: "A complete synthetic discovery answer." })) },
  } });
});

test.afterAll(async () => {
  await db.auditEvent.deleteMany({ where: { entityId: { in: [submissionId, queueId] } } });
  await db.problemSubmission.deleteMany({ where: { id: { in: [submissionId, queueId] } } });
  await db.organization.deleteMany({ where: { id: { in: [org, externalOrg] } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  const pairs = [["sign-in-global", "global"], ...users.flatMap(id => [["sign-in-account", email(id)], ["intake-review", id], ["preferences-account", id], ["discovery-account", id]])];
  await db.authRateLimit.deleteMany({ where: { key: { in: pairs.map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex")) } } });
  await db.$disconnect();
});

async function signIn(page: Page, id: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(email(id));
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("reviewer returns Website; organization member immediately sees server-rendered dashboard alert and resubmits", async ({ browser }) => {
  const staff = await browser.newContext();
  const owner = await browser.newContext();
  try {
    const reviewPage = await staff.newPage();
    await signIn(reviewPage, reviewer);
    await reviewPage.goto(`/app/review/${submissionId}`);
    await reviewPage.getByLabel("Feedback for the owner").fill(feedback);
    await reviewPage.getByRole("button", { name: "Request clarification" }).click();
    await expect(reviewPage.getByText("Waiting for the owner to update and resubmit the request.")).toBeVisible();
    const page = await owner.newPage();
    // A blocked refresh proves that the first render already has the pending task.
    await page.route("**/api/workspace/alerts?*", route => route.abort());
    await signIn(page, member);
    const banner = page.getByRole("region", { name: "Actions needing attention" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(title);
    await expect(banner).toContainText(feedback);
    await expect(page.getByRole("banner").locator('a[href="#workspace-alerts"]')).toHaveText("Actions (1)");
    expect(await banner.evaluate(node => !!(node.compareDocumentPosition(document.querySelector("main h1")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    const firstHtml = await page.request.get("/app");
    expect(await firstHtml.text()).toContain(`Clarification requested: ${title}`);
    const task = banner.getByRole("link", { name: "Respond to clarification" });
    await expect(task).toHaveAttribute("href", path);
    await page.unroute("**/api/workspace/alerts?*");
    await task.click();
    await expect(page).toHaveURL(path);
    const form = page.getByRole("region", { name: "Reviewer requested clarification" });
    await expect(form).toContainText(feedback);
    await form.getByLabel("Clarification response", { exact: true }).fill("The Website needs home, contact, and opening-hours pages.");
    await form.getByRole("button", { name: "Save response and resubmit" }).click();
    await expect(page.getByText("Your request is waiting for human review.")).toBeVisible();
    await expect(banner).not.toContainText(title);
    await expect(page.getByRole("banner").locator('a[href="#workspace-alerts"]')).toHaveText("Actions (0)");
    await page.goto("/app");
    await expect(banner).not.toContainText(title);
    const saved = await db.discoverySourceRecord.findFirstOrThrow({ where: { submissionId, questionVersion: "review-clarification-v1" } });
    expect(saved.authorUserId).toBe(member);
  } finally { await owner.close(); await staff.close(); }
});

test("active role controls fresh queue alerts, navigation, focus refresh, and accessible presentation", async ({ page }) => {
  await signIn(page, member);
  const banner = page.getByRole("region", { name: "Actions needing attention" });
  await expect(banner).not.toContainText("Review needs attention");
  for (const role of ["REVIEWER", "ADMIN"] as const) {
    await page.getByLabel("Workspace role", { exact: true }).selectOption(role);
    await expect(banner).toContainText("Review needs attention");
    const payload = await page.request.get(`/api/workspace/alerts?account=${member}&role=${role}`);
    expect(payload.headers()["cache-control"]).toContain("no-store");
    const alerts = await payload.json();
    expect(alerts.role).toBe(role);
    expect(alerts.items.every((item: { role: string }) => item.role === role)).toBe(true);
  }
  expect((await page.request.get(`/api/workspace/alerts?account=${member}&role=DEVELOPER`)).status()).toBe(403);
  await page.goto("/app/account");
  await expect(banner).toContainText("Review needs attention");
  await db.problemSubmission.update({ where: { id: queueId }, data: { state: "APPROVED" } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(banner).not.toContainText("Review needs attention");
  await db.problemSubmission.update({ where: { id: queueId }, data: { state: "SPECIFICATION_REVIEW" } });
  await page.goto("/app");
  await expect(banner).toContainText("Review needs attention");
  for (const theme of ["Light", "Dark"]) {
    await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const badge = page.getByRole("banner").locator('a[href="#workspace-alerts"]');
    await badge.focus(); await page.keyboard.press("Enter");
    await expect(banner).toBeFocused();
    for (const control of await page.locator('#workspace-alerts a, #workspace-alerts summary, .workspace-alert-badge').all()) {
      if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
  }
});
