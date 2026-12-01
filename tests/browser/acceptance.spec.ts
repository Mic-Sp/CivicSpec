import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { acceptanceFixture } from "../fixtures/acceptance";
import { hashPassword } from "../../src/server/auth/password";

const db = new PrismaClient();
const deliveryPath = "/app/builder/active";
const queuePath = "/app/review/deliveries";
const acceptPath = (id: string) => `/app/owner/projects/${id}/accept`;
let fixture: Awaited<ReturnType<typeof acceptanceFixture>>;
let full: Awaited<ReturnType<typeof fixture.project>>;
let revisions: Awaited<ReturnType<typeof fixture.project>>;

test.beforeAll(async () => {
  fixture = await acceptanceFixture(db, await hashPassword("CivicSpecPilot123!"));
  full = await fixture.project();
  revisions = await fixture.project();
});

test.afterAll(async () => {
  try {
    if (!fixture) return;
    const keys = [["sign-in-global", "global"], ...Object.values(fixture.ids).flatMap(id => [
      ["sign-in-account", `${id}@civicspec.local`], ["builder-claims", id], ["builder-delivery", id], ["delivery-decision", id], ["preferences-account", id],
    ])].map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex"));
    await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
    await fixture.cleanup();
  } finally {
    await db.$disconnect();
  }
});

async function signIn(page: Page, id: string) {
  await page.goto("/auth");
  await page.getByLabel("Email", { exact: true }).fill(`${id}@civicspec.local`);
  await page.getByLabel("Password", { exact: true }).fill("CivicSpecPilot123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/app");
}

async function signOut(page: Page) {
  await page.goto("/app");
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}

async function claimAndSubmit(page: Page, slug: string, builder: string) {
  await signIn(page, builder);
  await page.goto(`/app/builder/projects/${slug}`);
  await page.getByRole("checkbox", { name: /I reviewed the scope/ }).check();
  await page.getByRole("button", { name: "Claim project", exact: true }).click();
  await page.getByRole("link", { name: "Open active delivery", exact: true }).click();
  await page.getByRole("button", { name: "Set up private fork" }).click();
  await page.getByRole("textbox", { name: "Pull request number" }).fill("1");
  await page.getByRole("button", { name: "Register pull request" }).click();
  await submit(page);
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit Deliverable for Verification" }).click();
  await expect(page.getByText("Submitted for verification", { exact: true })).toBeVisible();
}

async function approve(page: Page) {
  await page.getByRole("textbox", { name: "Technical rationale" }).fill("PRIVATE_TECHNICAL_RATIONALE");
  await page.getByRole("textbox", { name: "What was built" }).fill("The checklist saves each completed task.");
  await page.getByRole("textbox", { name: "How the owner can test the deliverable" }).fill("Check a task and open the list again.");
  await page.getByRole("textbox", { name: "What the owner should see for criterion 1" }).fill("The check mark is still there.");
  await page.getByRole("button", { name: "Approve Technical Verification" }).click();
  await expect(page).toHaveURL(queuePath);
}

test("submitted delivery goes through reviewer verification, owner sign-off, merge, and a builder contribution", async ({ page }) => {
  await claimAndSubmit(page, full.opaqueSlug, fixture.ids.general);
  expect((await page.request.get(`${queuePath}/${full.id}`)).status()).toBe(404);
  await signOut(page);
  await signIn(page, fixture.ids.reviewer);
  await page.locator("#workspace-alerts").getByRole("link", { name: "Verify deliverable" }).click();
  await expect(page.getByRole("heading", { name: "Technical verification", exact: true })).toBeVisible();
  await expect(page.getByText(/Specification version 2/)).toBeVisible();
  await expect(page.getByText("Gitleaks passed", { exact: true })).toBeVisible();
  await expect(page.getByText("CI tests passed", { exact: true })).toBeVisible();
  await expect(page.locator("code")).toHaveText(/^[0-9a-f]{40}$/);
  await approve(page);
  await signOut(page);
  await signIn(page, fixture.ids.owner);
  await expect(page.locator("#workspace-alerts").getByRole("link", { name: "Review deliverable" })).toBeVisible();
  await page.goto("/app/owner/projects");
  await page.locator("article").getByRole("link", { name: "Review deliverable", exact: true }).click();
  await expect(page).toHaveURL(acceptPath(full.id));
  await expect(page.getByText("The check mark is still there.", { exact: true })).toBeVisible();
  expect(await page.content()).not.toMatch(/PRIVATE_TECHNICAL_RATIONALE|PRIVATE_CLAIM_REPO|Gitleaks passed|Exact head SHA/);
  await page.getByRole("checkbox", { name: /I reviewed the deliverable/ }).check();
  await page.getByRole("button", { name: "Accept Deliverable" }).click();
  await expect(page.getByRole("heading", { name: "Project complete" })).toBeVisible();
  await signOut(page);
  await signIn(page, fixture.ids.general);
  await page.goto("/app/builder/contributions");
  await expect(page.getByRole("heading", { name: "Shift checklist" })).toBeVisible();
  await expect(page.getByText("Synthetic exercise completion.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create verification link" })).toHaveCount(0);
  expect(await db.projectAssignment.count({ where: { projectId: full.id, status: "COMPLETED" } })).toBe(1);
  const unavailable = await page.request.get(`/verify/${"x".repeat(43)}`);
  expect(unavailable.status()).toBe(404);
  expect(unavailable.headers()["x-robots-tag"]).toBe("noindex, nofollow");
});

test("reviewer and owner revision requests route to the builder and both decision screens reflow", async ({ page }) => {
  await claimAndSubmit(page, revisions.opaqueSlug, fixture.ids.partner);
  await signOut(page);
  await signIn(page, fixture.ids.reviewer);
  await page.goto(`${queuePath}/${revisions.id}`);
  const scan = async () => {
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const target of await page.locator("main a, main button, main select, main textarea, .builder-claim-confirmation").all()) {
          if (await target.isVisible()) {
            const size = (await target.boundingBox())!;
            expect(size.height).toBeGreaterThanOrEqual(44);
            expect(size.width).toBeGreaterThanOrEqual(44);
          }
        }
        expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
      }
    }
  };
  await scan();
  await page.getByLabel("Affected criterion").selectOption("1");
  await page.getByRole("textbox", { name: "What needs to change" }).fill("The saved selection disappears.");
  await page.getByRole("textbox", { name: "Next step for the builder" }).fill("Check the saved state after reload.");
  await page.getByRole("button", { name: "Request Changes", exact: true }).click();
  await expect(page).toHaveURL(queuePath);
  await signOut(page);
  await signIn(page, fixture.ids.partner);
  await page.locator("#workspace-alerts").getByRole("link", { name: "View revision feedback" }).click();
  await expect(page).toHaveURL(deliveryPath);
  await expect(page.getByText(/The saved selection disappears/)).toBeVisible();
  await submit(page);
  await signOut(page);
  await signIn(page, fixture.ids.reviewer);
  await page.goto(`${queuePath}/${revisions.id}`);
  await approve(page);
  await signOut(page);
  await signIn(page, fixture.ids.owner);
  await page.goto(acceptPath(revisions.id));
  await scan();
  await page.getByRole("textbox", { name: "Revision notes" }).fill("The completed task still disappears when I reopen the list.");
  await page.getByRole("button", { name: "Request Revision" }).click();
  await expect(page).toHaveURL("/app/owner/projects");
  await signOut(page);
  await signIn(page, fixture.ids.partner);
  await page.locator("#workspace-alerts").getByRole("link", { name: "View revision feedback" }).click();
  await expect(page.getByText(/completed task still disappears/)).toBeVisible();
});
