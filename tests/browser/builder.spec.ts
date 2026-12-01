import { createHmac, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { calibrationExercise } from "../../src/lib/builder";
import { hashPassword } from "../../src/server/auth/password";

const db = new PrismaClient();
const run = randomUUID();
const testId = `builder_bind_${run}`;
const openTrial = `builder_open_${run}`;
const partnerTrial = `builder_partner_${run}`;
const testUsers = [testId, openTrial, partnerTrial];
const seeded = ["owner", "reviewer", "admin", "builder-open", "builder-priority", "builder-partner"];
const ids = new Map<string, string>();
const sentinel = /Synthetic Workforce Partner|Synthetic Pilot Cohort|Synthetic eligibility fixture|partnerOrgName|cohortLabel|attestationNote|priorityEligibility|partnerReferrals|MISSION_PRIORITY|PARTNER_PRIORITY/i;
const paths = ["/app/builder", "/app/builder/calibration"];

test.beforeAll(async () => {
  for (const local of seeded) {
    const user = await db.user.findUniqueOrThrow({ where: { email: `${local}@civicspec.local` }, select: { id: true } });
    ids.set(local, user.id);
  }
  const passwordHash = await hashPassword("CivicSpecPilot123!");
  for (const id of testUsers) {
    await db.user.create({ data: {
      id, email: `${id}@civicspec.local`, displayName: "Synthetic Local Builder",
      passwordHash, roles: { create: { role: "DEVELOPER" } },
      developerProfile: id === testId ? undefined : { create: {
        githubUserId: `synthetic:${id}`, githubUsername: `test-${id === openTrial ? "open" : "partner"}-${run.slice(0, 12)}`,
        githubVerifiedAt: new Date(), skills: [], interests: [],
      } },
      partnerReferrals: id !== partnerTrial ? undefined : { create: {
        partnerOrgName: "Synthetic Workforce Partner", status: "VERIFIED", consentRecorded: true,
        verifiedAt: new Date(), verifiedById: ids.get("admin")!,
      } },
    } });
  }
});

test.afterAll(async () => {
  await db.projectAssignment.deleteMany({ where: { developerId: { in: testUsers } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: testUsers } } });
  await db.user.deleteMany({ where: { id: { in: testUsers } } });
  const keys = [
    ["sign-in-global", "global"],
    ...[...seeded, ...testUsers].map(local => ["sign-in-account", `${local}@civicspec.local`]),
    ...testUsers.flatMap(id => [["builder-readiness", id], ["preferences-account", id]]),
  ].map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex"));
  await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
  await db.$disconnect();
});

async function signIn(page: Page, local: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(`${local}@civicspec.local`);
  await page.getByLabel("Password", { exact: true }).fill("CivicSpecPilot123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/app");
}

async function signOut(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}

test("Builder-only routes deny visitors, owners, reviewers and administrators", async ({ page }) => {
  for (const path of paths) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/auth\?returnTo=/);
  }
  for (const local of ["owner", "reviewer", "admin"]) {
    await signIn(page, local);
    await expect(page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Readiness" })).toHaveCount(0);
    for (const path of paths) {
      const response = await page.goto(`${path}?userId=${ids.get("builder-partner")}`);
      expect(response?.status()).toBe(404);
      await expect(page.getByText("Bypassed via verified referral", { exact: true })).toHaveCount(0);
      expect(await page.content()).not.toMatch(sentinel);
    }
    await page.goto("/app");
    await signOut(page);
  }
});

test("all seeded builders see their own readiness and confidential records stay out of HTML, Flight and the shell", async ({ page }) => {
  for (const [local, status, ready] of [
    ["builder-priority", "Passed", true], ["builder-partner", "Bypassed via verified referral", true], ["builder-open", "Not started", false],
  ] as const) {
    await signIn(page, local);
    await page.locator(".workspace-sidebar").getByRole("link", { name: "Readiness", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Builder readiness", exact: true })).toBeVisible();
    await expect(page.getByText("Verified", { exact: true })).toBeVisible();
    await expect(page.getByText("Available", { exact: true })).toBeVisible();
    await expect(page.getByText(status, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: ready ? "Ready to claim" : "Readiness incomplete" })).toBeVisible();
    for (const path of paths) {
      const url = `${path}?userId=${ids.get("builder-partner")}`;
      const html = await page.request.get(url);
      const flight = await page.request.get(url, { headers: { RSC: "1" } });
      expect(html.status()).toBe(200);
      expect(flight.status()).toBe(200);
      const read = `${await html.text()}\n${await flight.text()}`;
      expect(read).not.toMatch(sentinel);
      if (local !== "builder-partner") expect(read).not.toContain("Bypassed via verified referral");
    }
    expect(await page.getByRole("banner").innerText()).not.toMatch(/Bypassed|Verified referral|Sandbox Calibration|Ready to claim/i);
    await signOut(page);
  }
});

test("an independent builder can fail checks, retry, and reach readiness", async ({ page }) => {
  await signIn(page, openTrial);
  await page.locator(".workspace-sidebar").getByRole("link", { name: "Sandbox Calibration" }).click();
  const start = page.getByRole("button", { name: "Start calibration" });
  await start.focus();
  await page.keyboard.press("Enter");
  const editor = page.getByRole("textbox", { name: "Pickup rules JSON" });
  await expect(editor).toBeFocused();
  await expect(page.getByText("In progress", { exact: true })).toBeVisible();
  await page.reload();
  await expect(editor).toHaveValue(calibrationExercise.starter);
  await page.getByRole("button", { name: "Run calibration checks" }).click();
  await expect(page.getByText("Latest checks failed")).toBeVisible();
  await expect(page.getByText(/exactly one open slot must be available/)).toBeVisible();
  await editor.fill(calibrationExercise.starter.replace("2,", "1,"));
  await page.getByRole("button", { name: "Run calibration checks" }).click();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await expect(page.getByText(/Solution fingerprint/)).toBeVisible();
  await page.getByRole("link", { name: "Back to Builder readiness" }).click();
  await expect(page.getByRole("heading", { name: "Ready to claim" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Browse projects", exact: true })).toHaveAttribute("href", "/app/builder/projects");
  const history = await db.sandboxCalibration.findMany({ where: { userId: openTrial }, orderBy: { evaluatedAt: "asc" } });
  expect(history.map(item => item.passed)).toEqual([false, true]);
  expect(await db.auditEvent.count({ where: { entityType: "SandboxCalibration", entityId: { in: history.map(item => item.id) } } })).toBe(2);
  const project = await db.project.findUniqueOrThrow({ where: { opaqueSlug: "CS-001" }, select: { id: true } });
  const assignment = await db.projectAssignment.create({
    data: { projectId: project.id, developerId: openTrial, matchedTier: "GENERAL_ACCESS" },
  });
  await page.reload();
  await expect(page.getByText("Occupied", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Readiness incomplete" })).toBeVisible();
  await db.projectAssignment.update({ where: { id: assignment.id }, data: { status: "COMPLETED" } });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ready to claim" })).toBeVisible();
});

test("verified referral bypass survives a voluntary failed attempt", async ({ page }) => {
  await signIn(page, partnerTrial);
  await page.goto(paths[0]);
  await page.getByRole("link", { name: "Try optional calibration" }).click();
  await page.getByRole("button", { name: "Start calibration" }).click();
  await page.getByRole("button", { name: "Run calibration checks" }).click();
  await expect(page.getByText("Latest checks failed")).toBeVisible();
  await expect(page.getByText("Bypassed via verified referral", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to Builder readiness" }).click();
  await expect(page.getByRole("heading", { name: "Ready to claim" })).toBeVisible();
});

test("test handle binding works and the Builder action rejects a stale request after role removal", async ({ page }) => {
  await signIn(page, testId);
  await page.goto(paths[1]);
  await expect(page.getByRole("button", { name: "Start calibration" })).toHaveCount(0);
  await page.goto(paths[0]);
  await page.getByRole("textbox", { name: "Test GitHub handle" }).fill(`Test-${randomUUID().slice(0, 12)}`);
  const binding = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(paths[0]));
  await page.getByRole("button", { name: "Bind test handle" }).click();
  const request = await binding;
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByText(/Local test account/)).toBeVisible();
  await db.userRole.deleteMany({ where: { userId: testId, role: "DEVELOPER" } });
  const headers = await request.allHeaders();
  const reply = await page.request.post(paths[0], {
    headers: { "Next-Action": headers["next-action"], "Content-Type": headers["content-type"], Origin: new URL(request.url()).origin },
    data: request.postDataBuffer()!,
  });
  expect(await reply.text()).toContain("Builder readiness is unavailable.");
  expect(await db.auditEvent.count({ where: { actorId: testId, action: "LOCAL_GITHUB_HANDLE_BOUND" } })).toBe(1);
});

test("Builder views pass WCAG 2.2 AA axe checks, reflow and target-size checks in both themes", async ({ page }) => {
  await signIn(page, partnerTrial);
  for (const path of paths) {
    await page.goto(path);
    const editor = page.getByRole("textbox", { name: "Pickup rules JSON" });
    const draft = calibrationExercise.starter.replace("2,", "1,");
    if (path === paths[1]) {
      const start = page.getByRole("button", { name: "Start calibration" });
      if (await start.isVisible()) await start.click();
      await editor.fill(draft);
    }
    for (const theme of ["Light", "Dark"]) {
      const appearance = page.getByRole("banner").getByRole("group", { name: "Appearance", exact: true });
      await appearance.getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      if (path === paths[1]) await expect(editor).toHaveValue(draft);
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const control of await page.locator(".builder-view a, .builder-view button, .builder-view input, .builder-view textarea").all()) {
          if (await control.isVisible()) {
            const size = (await control.boundingBox())!;
            expect(size.height).toBeGreaterThanOrEqual(44);
            expect(size.width).toBeGreaterThanOrEqual(44);
          }
        }
        if (width === 320) await page.locator(".workspace-mobile-menu summary").focus();
        const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(scan.violations).toEqual([]);
      }
    }
  }
});
