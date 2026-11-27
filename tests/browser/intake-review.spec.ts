import { createHmac, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { questions } from "../../src/lib/discovery";
import { hashPassword } from "../../src/server/auth/password";

const db = new PrismaClient();
const password = "CivicSpecPilot123!";
const ownerEmail = `review_${randomUUID()}@civicspec.local`;
const reviewerEmail = "reviewer@civicspec.local";
const adminEmail = "admin@civicspec.local";
const builderEmail = "builder-open@civicspec.local";
const [org, pending, commercial] = Array.from({ length: 3 }, () => randomUUID());
const [submissionId, escalated] = [randomUUID(), randomUUID()];
const path = `/app/review/${submissionId}`;
let ownerId = "";
let reviewerId = "";
let adminId = "";

test.beforeAll(async () => {
  const passwordHash = await hashPassword(password);
  ownerId = (await db.user.create({ data: { email: ownerEmail, displayName: "Synthetic Review Owner",
    passwordHash, roles: { create: { role: "PROBLEM_OWNER" } } } })).id;
  reviewerId = (await db.user.findUniqueOrThrow({ where: { email: reviewerEmail } })).id;
  adminId = (await db.user.findUniqueOrThrow({ where: { email: adminEmail } })).id;
  for (const [id, name] of [[org, "Synthetic Verified Group"], [pending, "Synthetic Pending Group"], [commercial, "Synthetic Commercial Group"]]) {
    await db.organization.create({ data: {
      id, legalName: name, category: id === commercial ? "COMMERCIAL_DEFERRED" : "COMMUNITY_GROUP",
      noncommercialAttest: id !== commercial, eligibilityStatus: id === org ? "VERIFIED" : id === commercial ? "DEFERRED" : "PENDING",
      members: { create: { userId: ownerId } }, updatedAt: new Date("2001-01-01T00:00:00Z"),
    } });
  }
  for (const id of [submissionId, escalated]) {
    await db.problemSubmission.create({ data: {
      id, ownerId, organizationId: org, title: id === submissionId ? "Synthetic Shift Handoff" : "Synthetic Context Overflow",
      privacyNoticeAckAt: new Date(), createdAt: new Date("2001-01-01T00:00:00Z"),
      state: id === submissionId ? "SUBMITTED" : "DRAFT", aiEscalationReason: id === escalated ? "CONTEXT_OVERFLOW" : null,
      sourceRecords: { create: questions.map((question, index) => ({
        authorRole: "STAKEHOLDER", authorUserId: ownerId, sequenceNumber: index + 1,
        inputMode: index % 2 ? "CHAT" : "WIZARD", questionKey: question.key, questionText: question.text,
        content: "Staff use a paper checklist during shift changes.",
      })) },
    } });
  }
});

test.afterAll(async () => {
  await db.auditEvent.deleteMany({ where: { entityId: { in: [org, pending, commercial, submissionId, escalated] } } });
  await db.problemSubmission.deleteMany({ where: { id: { in: [submissionId, escalated] } } });
  await db.organization.deleteMany({ where: { id: { in: [org, pending, commercial] } } });
  await db.user.deleteMany({ where: { id: ownerId } });
  const pairs = [["sign-in-global", "global"], ...[reviewerEmail, adminEmail, ownerEmail, builderEmail].map(email => ["sign-in-account", email]),
    ...[reviewerId, adminId, ownerId].flatMap(id => [["intake-review", id], ["preferences-account", id], ["discovery-account", id]])];
  const keys = pairs.map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!)
    .update(`auth-limit:${scope}:${identity}`).digest("hex"));
  await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
  await db.$disconnect();
});

async function signIn(page: Page, email: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test("reviewer claims a scoped request and saves a structured draft with real provenance", async ({ page }) => {
  await signIn(page, reviewerEmail);
  await page.locator(".workspace-sidebar").getByRole("link", { name: "Specification queue" }).click();
  await expect(page.getByRole("heading", { name: "Specification queue" })).toBeVisible();
  const card = page.locator(".review-entries > li").filter({ has: page.getByRole("heading", { name: "Synthetic Shift Handoff" }) });
  await expect(page.locator(".review-entries > li").filter({ hasText: "Synthetic Context Overflow" })).toContainText("Context limit exceeded");
  await card.getByRole("button", { name: "Claim review" }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("region", { name: "Discovery history" })).toContainText("Staff use a paper checklist");
  await page.getByLabel("Plain-language summary").fill("A small checklist for staff changing shifts.");
  await page.getByLabel("In scope", { exact: true }).fill("One shift checklist");
  await page.getByLabel("Out of scope", { exact: true }).fill("Payments");
  await page.getByLabel("Acceptance criteria", { exact: true }).fill("Checked tasks remain visible after reload");
  await page.getByLabel("Technical stack", { exact: true }).fill("TypeScript");
  await page.getByLabel("Repository template").selectOption({ index: 1 });
  await page.getByLabel("Requirement 1 statement").fill("Save checked tasks.");
  await page.getByText("Choose stakeholder evidence (0 linked)", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Record 1 · Guided form/ }).check();
  await page.getByRole("link", { name: "Inspect linked record 1" }).click();
  await expect(page.locator(".discovery-history li").first()).toBeFocused();
  await page.getByRole("button", { name: "Save specification draft" }).click();
  await expect(page.getByText("Specification draft version 1 saved.", { exact: true })).toBeVisible();
  await page.getByLabel("Plain-language summary").fill("Updated scope for a single shift.");
  await page.getByRole("button", { name: "Save specification draft" }).click();
  await expect(page.getByText("Specification draft version 2 saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Plain-language summary")).toHaveValue("Updated scope for a single shift.");
  const saved = await db.specification.findMany({ where: { submissionId }, include: { requirements: { include: { sources: true } } } });
  expect(saved).toHaveLength(2);
  expect(saved.every(spec => spec.projectId === null && spec.requirements[0].sources.length === 1)).toBe(true);
});

test("administrator can verify eligibility, defer a commercial record, and request owner clarification", async ({ page }) => {
  await signIn(page, adminEmail);
  await page.goto(`/app/review/eligibility/${pending}`);
  await page.getByLabel("Eligibility decision").selectOption("VERIFIED");
  await page.getByLabel("Reviewer notes").fill("Reviewed the synthetic community attestation.");
  await page.getByRole("button", { name: "Record eligibility decision" }).click();
  await expect(page.getByText("Eligibility decision recorded.")).toBeVisible();
  await expect(page.locator("main .owner-status")).toHaveText("Verified");
  const decision = await db.auditEvent.findFirstOrThrow({ where: { entityId: pending, action: "OWNER_ELIGIBILITY_REVIEWED" } });
  expect(decision.actorId).toBe(adminId);

  await page.goto(`/app/review/eligibility/${commercial}`);
  await expect(page.getByLabel("Eligibility decision").locator("option")).toHaveText(["Deferred"]);
  await page.getByLabel("Reviewer notes").fill("Commercial purpose is outside pilot eligibility.");
  await page.getByRole("button", { name: "Record eligibility decision" }).click();
  await expect(page.getByText("Eligibility decision recorded.")).toBeVisible();
  await page.goto(path);
  await page.getByLabel("Feedback for the owner").fill("Who handles the shift handoff when the regular lead is away?");
  await page.getByRole("button", { name: "Request clarification" }).click();
  await expect(page.getByText("Waiting for the owner to update and resubmit the request.")).toBeVisible();
  await page.getByRole("banner").getByRole("button", { name: "Sign out", exact: true }).click();
  await signIn(page, ownerEmail);
  await page.goto(`/app/submissions/${submissionId}`);
  await expect(page.getByRole("region", { name: "Reviewer requested clarification" })).toContainText("Who handles the shift handoff");
  await expect(page.getByRole("link", { name: "Resume draft" })).toBeVisible();
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByText("Your request is waiting for human review.")).toBeVisible();
});

test("unauthenticated users and builders cannot open the queue or private review routes", async ({ page }) => {
  await page.goto("/app/review");
  await expect(page).toHaveURL(/\/auth\?returnTo=/);
  await signIn(page, builderEmail);
  for (const route of ["/app/review", path, `/app/review/eligibility/${pending}`]) {
    await page.goto(route);
    await expect(page.getByRole("heading", { name: /could not be found/i })).toBeVisible();
    expect(await page.content()).not.toMatch(/Staff use a paper checklist|Synthetic Pending Group/);
  }
});

test("queue, attestation, and workbench pass Light and Dark scans at 320px and desktop", async ({ page }) => {
  test.slow();
  await signIn(page, adminEmail);
  for (const route of ["/app/review", `/app/review/eligibility/${pending}`, path]) {
    await page.goto(route);
    for (const theme of ["Light", "Dark"]) {
      const radio = page.getByRole("banner").getByRole("radio", { name: theme, exact: true });
      await radio.check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        for (const control of await page.locator("main a, main button, main summary, main select, main textarea, main input:not([type=hidden])").all()) {
          if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
      }
    }
  }
});
