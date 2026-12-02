import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { builderContextPath, builderDeliveryPath, builderProjectsPath } from "../../src/lib/builder";
import { adminAuditPath, adminReportsPath, adminUsersPath, safetyReportPath } from "../../src/lib/governance";
import { hashPassword } from "../../src/server/auth/password";
import { claimFixture } from "../fixtures/claims";

const db = new PrismaClient();
const password = "CivicSpecPilot123!";
const adminId = randomUUID();
const reviewerId = randomUUID();
const targetId = randomUUID();
const contributionId = randomUUID();
const verificationPath = `/verify/${randomBytes(32).toString("base64url")}`;
const accountPath = `${adminUsersPath}/${targetId}`;
const email = (id: string) => `${id}@civicspec.local`;
const confidentialityMarkers = /PRIVATE_CLAIM_|PRIVATE_BROWSER_COHORT|PRIVATE_BROWSER_PARTNER|attestationNote|cohortLabel|partnerOrgName|MISSION_PRIORITY|PARTNER_PRIORITY|generalWindowOpens/i;
const axeTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
let fixture: Awaited<ReturnType<typeof claimFixture>>;
let project: Awaited<ReturnType<typeof fixture.project>>;

test.beforeAll(async () => {
  const passwordHash = await hashPassword(password);
  fixture = await claimFixture(db, passwordHash);
  const now = Date.now();
  project = await fixture.project({
    missionWindowOpens: new Date(now - 90_000), partnerWindowOpens: new Date(now - 60_000),
    generalWindowOpens: new Date(now - 30_000),
  }, true);
  const scope = await db.specification.findFirstOrThrow({ where: { projectId: project.id }, select: { id: true } });
  const record = await db.discoverySourceRecord.findFirstOrThrow({ where: { submissionId: project.submissionId }, select: { id: true } });
  await db.requirement.create({ data: { specificationId: scope.id, code: "REQ-01", statement: "Approved source evidence.",
    sources: { create: { sourceRecordId: record.id, verifiedByHuman: true } } } });
  const completed = await fixture.project({
    missionWindowOpens: new Date(now - 90_000), partnerWindowOpens: new Date(now - 60_000),
    generalWindowOpens: new Date(now - 30_000),
  });
  await db.project.update({ where: { id: completed.id }, data: { state: "COMPLETED", completedAt: new Date(now) } });
  await db.contributionRecord.create({ data: {
    id: contributionId, projectId: completed.id, developerId: fixture.ids.mission, specVersion: 2,
    acceptedSha: "a".repeat(40), prNumber: 1, assignmentId: randomUUID(), technicalReviewId: randomUUID(),
    ownerAcceptanceId: randomUUID(), mergeCommitSha: "b".repeat(40), neutralTitle: "Verified test contribution",
    neutralSummary: "A published contribution summary.", verifiedSkills: ["TypeScript"], completedAt: new Date(now),
    shareLink: { create: { opaqueToken: verificationPath.split("/").at(-1)!, publicName: "Test contributor" } },
  } });
  await db.user.createMany({ data: [
    { id: adminId, email: email(adminId), displayName: "Governance test administrator", passwordHash },
    { id: reviewerId, email: email(reviewerId), displayName: "Governance test reviewer", passwordHash },
    { id: targetId, email: email(targetId), displayName: "Governance test account", passwordHash },
  ] });
  await db.userRole.createMany({ data: [
    { userId: adminId, role: "ADMIN" }, { userId: adminId, role: "REVIEWER" }, { userId: reviewerId, role: "REVIEWER" },
    { userId: targetId, role: "DEVELOPER" },
  ] });
});

test.afterAll(async () => {
  try {
    if (fixture) {
      await db.contributionRecord.deleteMany({ where: { id: contributionId } });
      await db.safetyReport.deleteMany({ where: { reporterId: fixture.ids.owner } });
      await fixture.cleanup();
    }
    await db.user.deleteMany({ where: { id: { in: [adminId, reviewerId, targetId] } } });
  } finally {
    await db.$disconnect();
  }
});

async function signIn(page: Page, id: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(email(id));
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/app");
}

async function signOut(page: Page) {
  await page.goto("/app");
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}

async function assertNoPrivatePayload(page: Page, path: string, status: number) {
  for (const flight of path.startsWith("/api/") ? [false] : [false, true]) {
    const response = await page.request.get(flight ? `${path}?_rsc` : path, {
      headers: flight ? { RSC: "1" } : undefined, maxRedirects: 0,
    });
    const body = await response.text();
    expect(response.status(), `${path} (${flight ? "RSC" : "HTTP"})`).toBe(flight ? 200 : status);
    if (flight) {
      expect(response.headers()["content-type"]).toContain("text/x-component");
      if (status === 307) expect(body).toMatch(/NEXT_REDIRECT;[^;]+;\/auth/);
      if (status === 404) expect(body).toContain("NEXT_HTTP_ERROR_FALLBACK;404");
    }
    expect(body, path).not.toMatch(confidentialityMarkers);
  }
}

async function scan(page: Page, path: string) {
  await page.goto(path);
  for (const theme of ["Light", "Dark"]) {
    await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      const issues = await page.evaluate(() => {
        const selector = 'a[href], button, select, summary, textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), .theme-choice, .terms-choice, .role-choice';
        return {
          reflow: document.documentElement.scrollWidth - innerWidth,
          small: Array.from(document.querySelectorAll<HTMLElement>(selector)).flatMap(control => {
            if (!control.checkVisibility() || control.closest("details:not([open])") && control.tagName !== "SUMMARY") return [];
            const { width, height } = control.getBoundingClientRect();
            return width < 44 || height < 44 ? [{ label: control.textContent?.trim() || control.getAttribute("name"), width, height }] : [];
          }),
        };
      });
      expect(issues.reflow, `${path} ${theme} ${width} reflow`).toBeLessThanOrEqual(0);
      expect(issues.small, `${path} ${theme} ${width} controls`).toEqual([]);
      const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
      expect(results.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target }) => target) })), `${path} ${theme} ${width}`).toEqual([]);
    }
  }
}

test("all non-admin roles and visitors are denied on governance routes and receive no confidential payload", async ({ page }) => {
  const adminPaths = [adminUsersPath, accountPath, adminAuditPath, adminReportsPath];
  for (const path of adminPaths) await assertNoPrivatePayload(page, path, 307);
  await assertNoPrivatePayload(page, "/api/workspace/alerts", 401);
  for (const path of ["/", "/projects", `/projects/${project.opaqueSlug}`, verificationPath]) await assertNoPrivatePayload(page, path, 200);
  for (const [id, role] of [[fixture.ids.owner, "PROBLEM_OWNER"], [reviewerId, "REVIEWER"], [fixture.ids.mission, "DEVELOPER"], [adminId, "ADMIN"]]) {
    await signIn(page, id);
    for (const path of ["/app", "/app/account", "/", "/projects"]) await assertNoPrivatePayload(page, path, 200);
    await assertNoPrivatePayload(page, `/api/workspace/alerts?${new URLSearchParams({ account: id, role })}`, 200);
    if (id !== adminId) {
      await expect(page.locator(".workspace-sidebar").getByRole("link", { name: "People and roles" })).toHaveCount(0);
      for (const path of adminPaths) await assertNoPrivatePayload(page, path, 404);
    }
    await signOut(page);
  }
});

test("admin role and cohort changes are recorded; hidden form manipulation cannot remove own ADMIN", async ({ page }) => {
  await signIn(page, adminId);
  await page.getByRole("link", { name: "People and roles", exact: true }).first().click();
  await page.getByRole("textbox", { name: "Name, email, or account ID" }).fill(email(targetId));
  await page.getByRole("button", { name: "Search accounts" }).click();
  await page.getByRole("link", { name: "Governance test account" }).click();
  await expect(page).toHaveURL(accountPath);
  await page.getByRole("button", { name: "Grant Reviewer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Revoke Reviewer", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Revoke Reviewer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Grant Reviewer", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Grant Administrator", exact: true }).click();
  await expect(page.getByRole("button", { name: "Revoke Administrator", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Revoke Administrator", exact: true }).click();
  await expect(page.getByRole("button", { name: "Grant Administrator", exact: true })).toBeVisible();

  const priority = page.getByRole("button", { name: "Save priority eligibility" }).locator("..");
  await priority.getByLabel("Verification status").selectOption("VERIFIED");
  await priority.getByRole("button", { name: "Save priority eligibility" }).click();
  await expect(priority.getByRole("status")).toContainText("Priority eligibility saved.");
  await page.locator("summary").filter({ hasText: "Add a partner referral" }).click();
  const referral = page.getByRole("button", { name: "Add referral", exact: true }).locator("..");
  await referral.getByLabel("Partner organization").fill("PRIVATE_BROWSER_PARTNER");
  await referral.getByLabel("Cohort (optional)").fill("PRIVATE_BROWSER_COHORT");
  await referral.getByLabel("Verification status").selectOption("VERIFIED");
  await referral.getByRole("button", { name: "Add referral", exact: true }).click();
  await expect(referral.getByRole("alert")).toBeFocused();
  await referral.getByLabel("Partner organization").fill("PRIVATE_BROWSER_PARTNER");
  await referral.getByLabel("Cohort (optional)").fill("PRIVATE_BROWSER_COHORT");
  await referral.getByLabel("Verification status").selectOption("VERIFIED");
  await referral.getByRole("checkbox").check();
  await referral.getByRole("button", { name: "Add referral", exact: true }).click();
  await expect(page.locator("summary").filter({ hasText: /PRIVATE_BROWSER_PARTNER.*Verified/ })).toBeVisible();

  await page.goto(`${adminUsersPath}/${adminId}`);
  await expect(page.getByText("Your own Administrator role is protected.")).toBeVisible();
  const revoke = page.getByRole("button", { name: "Revoke Reviewer", exact: true });
  await revoke.locator("..").locator('input[name="role"]').evaluate(input => { (input as HTMLInputElement).value = "ADMIN"; });
  await revoke.click();
  await expect(revoke.locator("..").getByRole("alert")).toContainText("You cannot remove your own Administrator role.");
  expect(await db.userRole.count({ where: { userId: adminId, role: "ADMIN" } })).toBe(1);

  await page.goto(adminAuditPath);
  await expect(page.getByText("FREE_FORK_CI", { exact: true })).toBeVisible();
  await page.getByLabel("Event type").selectOption("PRIORITY_ELIGIBILITY_CHANGED");
  await page.getByLabel("Actor ID or email").fill(email(adminId));
  await page.getByLabel("Entity ID or project code").fill(targetId);
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel("From date").fill(today);
  await page.getByLabel("Through date").fill(today);
  await page.getByRole("button", { name: "Apply audit filters" }).click();
  await expect(page.getByRole("heading", { name: "PRIORITY_ELIGIBILITY_CHANGED", exact: true })).toBeVisible();
  await expect(page.getByText("Decision changed from No prior record to Verified.")).toBeVisible();
  expect(await page.content()).not.toMatch(/PRIVATE_BROWSER_PARTNER|PRIVATE_BROWSER_COHORT/);
  await expect(page.getByRole("button", { name: /edit event|delete event/i })).toHaveCount(0);
});

test("safety reports stay in the moderation queue and details never appear in the audit explorer", async ({ page }) => {
  const details = `PRIVATE_REPORT_${targetId}`;
  await signIn(page, fixture.ids.owner);
  await page.goto(safetyReportPath);
  await page.getByLabel("Category").selectOption("EXPLOITATION");
  await page.getByLabel("What happened?").fill(details);
  await page.getByRole("button", { name: "Submit private report" }).click();
  await expect(page.getByRole("status").filter({ hasText: /submitted for administrator/ })).toBeVisible();
  await signOut(page);
  await signIn(page, adminId);
  await page.goto(adminReportsPath);
  const report = page.locator(".governance-list li").filter({ hasText: details });
  await expect(report.getByRole("heading", { name: "Exploitation · Open" })).toBeVisible();
  await report.getByLabel("Disposition").selectOption("RESOLVED");
  await report.getByRole("button", { name: "Save report status" }).click();
  await expect(report.getByRole("heading", { name: "Exploitation · Resolved" })).toBeVisible();
  await page.goto(adminAuditPath);
  expect(await page.content()).not.toContain(details);
});

test("assigned context opens only for the confirmed builder and closes immediately on withdrawal", async ({ page }) => {
  await signIn(page, fixture.ids.general);
  await assertNoPrivatePayload(page, builderContextPath, 404);
  await page.goto(`${builderProjectsPath}/${project.opaqueSlug}`);
  await page.getByRole("checkbox", { name: /I reviewed the scope/ }).check();
  await page.getByRole("button", { name: "Claim project", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Claim confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "Open active delivery" }).click();
  await page.getByRole("link", { name: "Open approved project context" }).click();
  await expect(page.getByRole("heading", { name: "Assigned project context" })).toBeVisible();
  await expect(page.getByText("PRIVATE_CLAIM_TRANSCRIPT", { exact: true })).toBeVisible();
  await scan(page, builderContextPath);
  await page.goto(`${builderProjectsPath}/${project.opaqueSlug}`);
  await page.getByRole("checkbox", { name: "I want to release this claim." }).check();
  await page.getByRole("button", { name: "Release claim", exact: true }).click();
  await expect(page).toHaveURL(builderProjectsPath);
  await assertNoPrivatePayload(page, builderContextPath, 404);
});

test("populated governance routes support Light and Dark, 44px controls, 320px reflow, and keyboard filtering", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, adminId);
  for (const path of [adminUsersPath, accountPath, adminAuditPath, adminReportsPath, safetyReportPath]) await scan(page, path);
  await page.goto(adminAuditPath);
  const filter = page.getByLabel("Event type");
  await filter.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Actor ID or email")).toBeFocused();
  const outline = await page.getByLabel("Actor ID or email").evaluate(field => ({
    style: getComputedStyle(field).outlineStyle, width: getComputedStyle(field).outlineWidth,
  }));
  expect(outline).toEqual({ style: "solid", width: "3px" });
  for (const label of ["Entity ID or project code", "From date"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByLabel(label)).toBeFocused();
  }
  // Chromium tabs through the segments of each native date control.
  for (const next of [page.getByLabel("Through date"), page.getByRole("button", { name: "Apply audit filters" })]) {
    for (let tab = 0; tab < 6; tab++) {
      await page.keyboard.press("Tab");
      if (await next.evaluate(node => node === document.activeElement)) break;
    }
    await expect(next).toBeFocused();
  }
});

test("core public and role-specific route shells reflow and meet automated Light and Dark checks", async ({ page }) => {
  test.setTimeout(180_000);
  for (const path of ["/", "/projects", `/projects/${project.opaqueSlug}`, "/auth", verificationPath, `/verify/${"x".repeat(43)}`]) await scan(page, path);
  const paths: [string, string[]][] = [
    [fixture.ids.owner, ["/app", "/app/owner/eligibility", "/app/submissions", "/app/owner/projects"]],
    [reviewerId, ["/app", "/app/review", "/app/review/deliveries"]],
    [fixture.ids.general, ["/app", "/app/builder", builderProjectsPath, builderDeliveryPath]],
    [adminId, ["/app", "/app/account"]],
  ];
  for (const [id, routes] of paths) {
    await signIn(page, id);
    for (const path of routes) await scan(page, path);
    await signOut(page);
  }
});
