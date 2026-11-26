import { createHmac, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { questions } from "../../src/lib/discovery";
import { hashPassword } from "../../src/server/auth/password";

const prisma = new PrismaClient();
const email = `${randomUUID()}@civicspec.local`;
const password = "CivicSpecPilot123!";
const orgs = [randomUUID(), randomUUID()];
const [id, pending, overflow, review] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const requests = [id, pending, overflow, review];
const overview = (request: string) => `/app/submissions/${request}`;
let owner = "";

test.beforeAll(async () => {
  const user = await prisma.user.create({ data: { email, displayName: "Synthetic Profile Owner",
    passwordHash: await hashPassword(password), roles: { create: { role: "PROBLEM_OWNER" } } } });
  owner = user.id;
  for (const [index, organization] of orgs.entries()) {
    await prisma.organization.create({ data: { id: organization, legalName: "Synthetic Profile Group",
      category: "COMMUNITY_GROUP", eligibilityStatus: index ? "PENDING" : "VERIFIED", noncommercialAttest: true,
      members: { create: { userId: owner } } } });
  }
  for (const request of requests) {
    await prisma.problemSubmission.create({ data: { id: request, ownerId: owner,
      organizationId: request === pending ? orgs[1] : orgs[0], title: "Synthetic Volunteer Checklist", privacyNoticeAckAt: new Date(),
      sourceRecords: { create: questions.map((question, index) => ({
        authorRole: "STAKEHOLDER", authorUserId: owner, inputMode: index % 2 ? "CHAT" : "WIZARD",
        questionKey: question.key, questionText: question.text, sequenceNumber: index + 1,
        content: ["We miss handoffs between volunteer shifts.", "Volunteers use a shared paper checklist.",
          "Start with one location.", "All shift tasks are checked before handoff."][index],
      })) },
    } });
  }
  // Legacy records can be longer than the individual answer form allows.
  await prisma.discoverySourceRecord.create({ data: { submissionId: overflow, authorRole: "STAKEHOLDER",
    authorUserId: owner, inputMode: "CHAT", sequenceNumber: 5, content: "Long synthetic history. ".repeat(5000) } });
});

test.afterAll(async () => {
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: requests } } });
  await prisma.problemSubmission.deleteMany({ where: { id: { in: requests } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { id: owner } });
  const pairs = [["sign-in-global", "global"], ["sign-in-account", email],
    ...["discovery-account", "discovery-analysis", "preferences-account"].map(scope => [scope, owner])];
  const keys = pairs.map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!)
    .update(`auth-limit:${scope}:${identity}`).digest("hex"));
  await prisma.authRateLimit.deleteMany({ where: { key: { in: keys } } });
  await prisma.$disconnect();
});

async function signIn(page: Page) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("offline analysis links original source, confirms an interpretation, and preserves corrections", async ({ page }) => {
  await signIn(page);
  await page.goto(`${overview(id)}/profile`);
  await page.getByRole("button", { name: "Run discovery analysis" }).click();
  await expect(page.getByText("Analysis saved.", { exact: false })).toBeVisible();
  const problem = page.getByRole("region", { name: "Problem and desired outcome" });
  const sourceLink = problem.getByRole("link", { name: "View source 1" });
  await sourceLink.click();
  const anchor = (await sourceLink.getAttribute("href"))!;
  await expect(page.locator(anchor)).toContainText("We miss handoffs between volunteer shifts.");
  expect(new URL(page.url()).hash).toBe(anchor);
  await expect(page.locator(anchor)).toBeFocused();
  await problem.getByRole("button", { name: "Confirm interpretation" }).click();
  await expect(problem.getByText("Confirmed", { exact: true })).toBeVisible();
  const maintenance = page.getByRole("region", { name: "Maintenance and handoff" });
  const answer = maintenance.getByRole("textbox");
  await answer.fill("One shift lead will maintain it.");
  await maintenance.getByRole("button", { name: "Save answer" }).click();
  await expect(maintenance.getByText("One shift lead will maintain it.", { exact: true })).toBeVisible();
  await answer.fill("Two shift leads will maintain it.");
  await maintenance.getByRole("button", { name: "Save correction" }).click();
  await expect(maintenance.getByText("Two shift leads will maintain it.", { exact: true })).toBeVisible();
  const history = page.getByRole("region", { name: "Discovery history" });
  await expect(history.getByRole("link", { name: "View correction" })).toBeVisible();
  await expect(history).toContainText("One shift lead will maintain it.");
  await page.getByRole("button", { name: "Request human help" }).click();
  await expect(page.getByText("You requested human help with this submission.")).toBeVisible();
});

test("overview enforces eligibility and acknowledgment, submits eligible drafts, and retains transcript access", async ({ page }) => {
  await signIn(page);
  await page.goto(overview(pending));
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  await expect(page.getByText("Pending review", { exact: true })).toBeVisible();
  await prisma.problemSubmission.update({ where: { id: pending }, data: { privacyNoticeAckAt: null } });
  await page.reload();
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  await expect(page.getByText("Missing", { exact: true })).toBeVisible();
  await page.goto(overview(review));
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByText("Your request is waiting for human review.")).toBeVisible();
  await page.getByRole("link", { name: "View original transcript" }).click();
  await expect(page.getByRole("region", { name: "Discovery history" })).toContainText("We miss handoffs");
});

test("overflow is visible and both owner views pass Light and Dark reflow and accessibility scans", async ({ page }) => {
  test.slow();
  await signIn(page);
  const count = await prisma.discoverySourceRecord.count({ where: { submissionId: overflow } });
  await page.goto(`${overview(overflow)}/profile`);
  await page.getByRole("button", { name: "Run discovery analysis" }).click();
  await expect(page.locator(".owner-notice")).toContainText("exceeds the analysis limit");
  expect(await prisma.discoverySourceRecord.count({ where: { submissionId: overflow } })).toBe(count);
  expect(await prisma.projectProfile.count({ where: { submissionId: overflow } })).toBe(0);
  for (const path of [overview(id), `${overview(id)}/profile`]) {
    await page.goto(path);
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        for (const control of await page.locator("main a, main button, main textarea").all()) {
          if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
        expect(scan.violations).toEqual([]);
      }
    }
  }
});
