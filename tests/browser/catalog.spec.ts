import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { catalogFixture } from "../fixtures/catalog";

const db = new PrismaClient();
let fixture: Awaited<ReturnType<typeof catalogFixture>>;
const forbiddenFields = ["PriorityEligibility", "PartnerReferral", "RoutingPolicy", "missionWindowOpens", "partnerWindowOpens", "generalWindowOpens", "RepositoryReference", "DiscoverySourceRecord", "anonymizedById"];
test.beforeAll(async () => { fixture = await catalogFixture(db); });
test.afterAll(async () => {
  await fixture.cleanup();
  const keys = [["sign-in-global", "global"], ["sign-in-account", "builder-open@civicspec.local"]].map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex"));
  await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
  await db.$disconnect();
});
function noLeaks(body: string) {
  for (const value of [...fixture.forbidden, ...forbiddenFields, "Example Community Food Pantry", "owner@civicspec.local", "Synthetic Technical Reviewer", "civicspec-org/"]) expect(body).not.toContain(value);
}

test("visitors browse seeded and newly published anonymous opportunities, filter, and open a safe brief", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Public navigation" }).getByRole("link", { name: "Browse projects" }).click();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByRole("heading", { name: "Browse projects", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View CS-001", exact: true })).toBeVisible();
  await page.getByLabel("Keyword", { exact: true }).fill(`Catalogneedle${fixture.token}`);
  await page.getByLabel("Tech stack", { exact: true }).fill("typescript");
  await page.getByLabel("Complexity", { exact: true }).selectOption("FOUNDATIONAL");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator(".catalog-card")).toHaveCount(1);
  await page.getByLabel("Tech stack", { exact: true }).fill("Python");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: "No matching projects" })).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await page.goto(`/projects/${fixture.visible.opaqueSlug}`);
  for (const title of ["Scope and boundaries", "Requirements and acceptance criteria", "Tech stack and starter template", "Participation and handoff"]) await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Join as a Builder" })).toHaveAttribute("href", "/auth?mode=register&returnTo=%2Fapp");
  await expect(page.getByRole("button", { name: /claim/i })).toHaveCount(0);
  noLeaks(await page.content());
  await page.getByRole("link", { name: "Join as a Builder" }).click();
  await expect(page.getByRole("heading", { name: "Join CivicSpec" })).toBeVisible();
});

test("public HTML and React server responses omit private identities, repository paths, source records, and tiers", async ({ request, page }) => {
  test.slow();
  const paths = ["/", "/projects", "/projects/CS-001", `/projects/${fixture.visible.opaqueSlug}`];
  for (const path of paths) {
    const html = await request.get(path); expect(html.status()).toBe(200); noLeaks(await html.text());
    const flight = await request.get(`${path}${path.includes("?") ? "&" : "?"}_rsc=privacy`, { headers: { RSC: "1" } });
    expect(flight.status()).toBe(200); expect(flight.headers()["content-type"]).toContain("text/x-component"); noLeaks(await flight.text());
  }
  // An authenticated but unassigned builder gets the same anonymous projection.
  await page.goto("/auth"); await page.getByLabel("Email", { exact: true }).fill("builder-open@civicspec.local");
  await page.getByLabel("Password", { exact: true }).fill("CivicSpecPilot123!"); await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto(`/projects/${fixture.visible.opaqueSlug}`); noLeaks(await page.content());
  await expect(page.getByRole("heading", { name: "Rotating task checklist", exact: true })).toBeVisible();
});

test("unpublished, closed, unreleased, unreviewed, absent, and cancelled opportunities return neutral 404s", async ({ page }) => {
  for (const project of [fixture.draft, fixture.cancelled, fixture.unreviewed, fixture.noProfile, fixture.early]) {
    const response = await page.goto(`/projects/${project.opaqueSlug}`); expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Project unavailable" })).toBeVisible(); noLeaks(await page.content());
  }
  expect((await page.goto("/projects/CS-99999999999999999999999"))?.status()).toBe(404);
  await page.goto(`/projects/${fixture.visible.opaqueSlug}`);
  await db.project.update({ where: { id: fixture.visible.id }, data: { state: "CANCELLED" } });
  try { expect((await page.reload())?.status()).toBe(404); await expect(page.getByRole("heading", { name: "Project unavailable" })).toBeVisible(); }
  finally { await db.project.update({ where: { id: fixture.visible.id }, data: { state: "PUBLISHED" } }); }
});

test("landing, catalog, empty results, and detail meet Light/Dark keyboard, 44px, and 320px accessibility checks", async ({ page }) => {
  test.slow();
  for (const path of ["/", "/projects", "/projects?q=no-such-opportunity-catalog", "/projects/CS-001"]) {
    await page.goto(path);
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("radio", { name: theme, exact: true }).check();
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const control of await page.locator('main a, main button, main input:not([type="hidden"]), main select, header a').all()) {
          const box = await control.boundingBox(); if (box) expect(box.height).toBeGreaterThanOrEqual(44);
        }
        const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(scan.violations).toEqual([]);
      }
    }
  }
  await page.goto("/projects");
  await page.getByLabel("Keyword", { exact: true }).fill("Draft search");
  await page.getByRole("radio", { name: "Dark", exact: true }).check();
  await expect(page.getByLabel("Keyword", { exact: true })).toHaveValue("Draft search");
  await page.getByLabel("Keyword", { exact: true }).focus(); await page.keyboard.press("Tab");
  await expect(page.getByLabel("Tech stack", { exact: true })).toBeFocused();
  expect(await page.getByLabel("Tech stack", { exact: true }).evaluate(node => getComputedStyle(node).outlineWidth)).toBe("3px");
  await page.getByLabel("Tech stack", { exact: true }).fill("TypeScript");
  await page.keyboard.press("Enter"); await expect(page).toHaveURL(/q=Draft\+search&stack=TypeScript/);
});

test("public filtering and project navigation work without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage(); await page.goto("/projects");
    await page.getByLabel("Keyword", { exact: true }).fill(`Catalogneedle${fixture.token}`);
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.locator(".catalog-card")).toHaveCount(1);
    await page.getByRole("link", { name: `View ${fixture.visible.opaqueSlug}`, exact: true }).click();
    await expect(page.getByRole("heading", { name: "Rotating task checklist", exact: true })).toBeVisible();
  } finally { await context.close(); }
});
