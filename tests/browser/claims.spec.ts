import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { builderProjectsPath } from "../../src/lib/builder";
import { hashPassword } from "../../src/server/auth/password";
import { claimFixture } from "../fixtures/claims";

const db = new PrismaClient();
const queue = builderProjectsPath;
const detail = (slug: string) => `${queue}/${slug}`;
const privateFields = /PRIVATE_CLAIM_|attestationNote|partnerOrgName|cohortLabel|missionWindowOpens|partnerWindowOpens|generalWindowOpens|MISSION_PRIORITY|PARTNER_PRIORITY|GENERAL_ACCESS|Example Community Food Pantry/i;
const conflict = "This opportunity is no longer available to claim.";
let fixture: Awaited<ReturnType<typeof claimFixture>>;
let phased: Awaited<ReturnType<typeof fixture.project>>;
let open: Awaited<ReturnType<typeof fixture.project>>;
let accessibilityProject: Awaited<ReturnType<typeof fixture.project>>;

test.beforeAll(async () => {
  fixture = await claimFixture(db, await hashPassword("CivicSpecPilot123!"));
  const now = Date.now();
  phased = await fixture.project({
    missionWindowOpens: new Date(now - 60000), partnerWindowOpens: new Date(now + 86400000), generalWindowOpens: new Date(now + 172800000),
  });
  const openWindows = {
    missionWindowOpens: new Date(now - 90000), partnerWindowOpens: new Date(now - 60000), generalWindowOpens: new Date(now - 30000),
  };
  open = await fixture.project(openWindows);
  accessibilityProject = await fixture.project(openWindows);
});

test.afterAll(async () => {
  try {
    if (!fixture) return;
    const identities = Object.values(fixture.ids);
    await fixture.cleanup();
    const keys = [
      ["sign-in-global", "global"], ["sign-in-account", "builder-priority@civicspec.local"],
      ...identities.flatMap(id => [["sign-in-account", `${id}@civicspec.local`], ["builder-claims", id], ["preferences-account", id]]),
    ].map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex"));
    await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
  } finally {
    await db.$disconnect();
  }
});

async function signIn(page: Page, local: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(`${local}@civicspec.local`);
  await page.getByLabel("Password", { exact: true }).fill("CivicSpecPilot123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/app");
}

async function signOut(page: Page) {
  await page.goto("/app");
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}

async function claim(page: Page) {
  await page.getByRole("checkbox", { name: /I reviewed the scope/ }).check();
  await page.getByRole("button", { name: "Claim project", exact: true }).click();
}

async function release(page: Page) {
  await page.getByRole("checkbox", { name: "I want to release this claim." }).check();
  await page.getByRole("button", { name: "Release claim", exact: true }).click();
  await expect(page).toHaveURL(queue);
}

test("Builder access and routing are checked on list, direct links, and anonymous public responses", async ({ page }) => {
  await page.goto(queue);
  await expect(page).toHaveURL(/\/auth\?returnTo=/);
  await signIn(page, fixture.ids.owner);
  expect((await page.request.get(queue)).status()).toBe(404);
  expect((await page.request.get(detail(phased.opaqueSlug))).status()).toBe(404);
  await signOut(page);

  for (const account of ["mission", "partner", "general", "unready"] as const) {
    await signIn(page, fixture.ids[account]);
    await page.locator(".workspace-sidebar").getByRole("link", { name: "Builder projects", exact: true }).click();
    const allowed = account === "mission";
    await expect(page.getByRole("link", { name: `View ${phased.opaqueSlug}`, exact: true })).toHaveCount(allowed ? 1 : 0);
    await expect(page.getByRole("heading", { name: account === "unready" ? "Check your readiness" : "Available opportunities" })).toBeVisible();
    expect(await page.content()).not.toMatch(privateFields);
    const href = detail(phased.opaqueSlug);
    const response = await page.request.get(href);
    const flight = await page.request.get(href, { headers: { RSC: "1" } });
    expect(response.status()).toBe(allowed ? 200 : 404);
    expect(`${await response.text()}\n${await flight.text()}`).not.toMatch(privateFields);
    if (!allowed) {
      await page.goto(href);
      await expect(page.getByRole("heading", { name: "Project unavailable" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Claim project" })).toHaveCount(0);
    }
    expect((await page.request.get(`/projects/${phased.opaqueSlug}`)).status()).toBe(404);
    await signOut(page);
  }
  await signIn(page, "builder-priority");
  await page.goto(queue);
  await page.getByRole("link", { name: "View CS-001", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tech stack and starter template" })).toBeVisible();
  await expect(page.getByText(/Synthetic Next.js \+ TypeScript starter.*synthetic-v1/)).toBeVisible();
  expect(await page.content()).not.toMatch(/synthetic\.invalid|cs-001-workspace|Example Community Food Pantry/i);
});

test("competing claim requests yield one confirmed assignment and one generic conflict, then release reopens the project", async ({ page, browser }) => {
  const otherContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    const href = detail(open.opaqueSlug);
    await Promise.all([signIn(page, fixture.ids.general), signIn(other, fixture.ids.partner)]);
    await Promise.all([page.goto(href), other.goto(href)]);
    await Promise.all([claim(page), claim(other)]);
    const outcomes = await Promise.all([page, other].map(async tab => {
      await expect(tab.getByRole("heading", { name: "Claim confirmed" }).or(tab.getByText(conflict, { exact: true }))).toBeVisible();
      return await tab.getByRole("heading", { name: "Claim confirmed" }).isVisible();
    }));
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const winner = outcomes[0] ? page : other;
    const loser = outcomes[0] ? other : page;
    const error = loser.locator(".builder-form").getByRole("alert");
    await expect(error).toHaveText(conflict);
    await expect(error).toBeFocused();
    await expect(winner.getByText("Repository setup pending", { exact: true })).toBeVisible();
    await winner.goto(queue);
    await expect(winner.getByRole("heading", { name: "Your active claim" })).toBeVisible();
    await expect(winner.getByRole("heading", { name: "Available opportunities" })).toHaveCount(0);
    await winner.getByRole("link", { name: "Manage claim" }).click();
    await release(winner);
    await expect(winner.getByRole("link", { name: `View ${open.opaqueSlug}`, exact: true })).toBeVisible();
    await loser.goto(href);
    await expect(loser.getByRole("button", { name: "Claim project" })).toBeVisible();
    expect(await db.projectAssignment.count({ where: { projectId: open.id, status: "WITHDRAWN" } })).toBe(1);
  } finally {
    await otherContext.close();
  }
});

test("queue, confirmation, and release meet Light/Dark accessibility and reflow checks", async ({ page }) => {
  await signIn(page, fixture.ids.mission);
  await page.goto(queue);
  const scan = async () => {
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const target of await page.locator("main a, main button, .builder-claim-confirmation").all()) {
          if (await target.isVisible()) {
            const size = (await target.boundingBox())!;
            expect(size.height).toBeGreaterThanOrEqual(44);
            expect(size.width).toBeGreaterThanOrEqual(44);
          }
        }
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(results.violations).toEqual([]);
      }
    }
  };
  await expect(page.getByRole("heading", { name: "Available opportunities" })).toBeVisible();
  await scan();
  await page.goto(detail(accessibilityProject.opaqueSlug));
  const confirmation = page.getByRole("checkbox", { name: /I reviewed the scope/ });
  await confirmation.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Claim project", exact: true })).toBeFocused();
  await scan();
  await claim(page);
  await expect(page.getByRole("heading", { name: "Claim confirmed" })).toBeVisible();
  await scan();
  await release(page);
});
