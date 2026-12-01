import { createHmac, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { claimFixture } from "../fixtures/claims";
import { hashPassword } from "../../src/server/auth/password";

const db = new PrismaClient();
const receipts: string[] = [];
const deliveryPath = "/app/builder/active";
const submitLabel = "Submit Deliverable for Verification";
let fixture: Awaited<ReturnType<typeof claimFixture>>;
let good: Awaited<ReturnType<typeof fixture.project>>;
let blocked: Awaited<ReturnType<typeof fixture.project>>;

test.beforeAll(async () => {
  fixture = await claimFixture(db, await hashPassword("CivicSpecPilot123!"));
  const at = Date.now();
  const windows = { missionWindowOpens: new Date(at - 3000), partnerWindowOpens: new Date(at - 2000), generalWindowOpens: new Date(at - 1000) };
  good = await fixture.project(windows, true);
  blocked = await fixture.project(windows, true);
});

test.afterAll(async () => {
  try {
    if (!fixture) return;
    const keys = [["sign-in-global", "global"], ...Object.values(fixture.ids).flatMap(id => [
      ["sign-in-account", `${id}@civicspec.local`], ["builder-claims", id], ["builder-delivery", id], ["preferences-account", id],
    ])].map(([scope, identity]) => createHmac("sha256", process.env.CIVICSPEC_BROWSER_AUTH_SECRET!).update(`auth-limit:${scope}:${identity}`).digest("hex"));
    await db.authRateLimit.deleteMany({ where: { key: { in: keys } } });
    await db.processedWebhookEvent.deleteMany({ where: { deliveryId: { in: receipts } } });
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

async function claimAndOpen(page: Page, id: string, slug: string) {
  await signIn(page, id);
  await page.goto(`/app/builder/projects/${slug}`);
  await page.getByRole("checkbox", { name: /I reviewed the scope/ }).check();
  await page.getByRole("button", { name: "Claim project", exact: true }).click();
  await page.getByRole("link", { name: "Open active delivery", exact: true }).click();
  await expect(page).toHaveURL(deliveryPath);
}

async function register(page: Page, number: string) {
  await page.getByRole("button", { name: "Set up private fork" }).click();
  await expect(page.getByText("Synthetic fork ready", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Pull request number" }).fill(number);
  await page.getByRole("button", { name: "Register pull request" }).click();
  await expect(page.getByText(`Synthetic pull request #${number}`, { exact: true })).toBeVisible();
}

test("active delivery is role- and assignment-scoped and falls back to a neutral empty view", async ({ page }) => {
  await page.goto(deliveryPath);
  await expect(page).toHaveURL(/\/auth\?returnTo=/);
  await signIn(page, fixture.ids.owner);
  expect((await page.request.get(deliveryPath)).status()).toBe(404);
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await signIn(page, fixture.ids.unready);
  await page.goto(deliveryPath);
  await expect(page.getByRole("heading", { name: "No active assignment" })).toBeVisible();
  expect(await page.content()).not.toMatch(/PRIVATE_CLAIM_|partnerOrgName|MISSION_PRIORITY/);
});

test("synthetic setup and submission are SHA-bound and only signed new commits reset their state", async ({ page }) => {
  await claimAndOpen(page, fixture.ids.general, good.opaqueSlug);
  await register(page, "1");
  const submitted = page.getByText("Submitted for verification", { exact: true });
  await page.getByRole("button", { name: submitLabel }).click();
  await expect(submitted).toBeVisible();
  const pull = await db.pullRequestReference.findFirstOrThrow({ where: { projectId: good.id }, include: { repository: true } });
  const sha = "c".repeat(40);
  const body = JSON.stringify({
    action: "synchronize", repository: { id: pull.repository.githubRepoId },
    pull_request: { id: pull.githubPrId, number: 1, state: "open", head: { sha }, updated_at: new Date().toISOString() },
  });
  const signature = `sha256=${createHmac("sha256", process.env.CIVICSPEC_BROWSER_WEBHOOK_SECRET!).update(body).digest("hex")}`;
  const id = randomUUID();
  receipts.push(id);
  async function deliver(digest: string) {
    return page.request.post("/api/github/webhooks", { data: body, headers: {
      "content-type": "application/json", "x-hub-signature-256": digest, "x-github-event": "pull_request", "x-github-delivery": id,
    } });
  }
  expect((await deliver("sha256=" + "0".repeat(64))).status()).toBe(401);
  expect(await db.processedWebhookEvent.count({ where: { deliveryId: id } })).toBe(0);
  expect((await deliver(signature)).status()).toBe(204);
  expect((await deliver(signature)).status()).toBe(204);
  expect(await db.processedWebhookEvent.count({ where: { deliveryId: id } })).toBe(1);
  await page.reload();
  await expect(page.getByText(sha, { exact: true })).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toHaveCount(2);
  await expect(submitted).toHaveCount(0);
  await expect(page.getByRole("button", { name: submitLabel })).toBeDisabled();
  expect(await page.content()).not.toMatch(/PRIVATE_CLAIM_|partnerOrgName|MISSION_PRIORITY/);
});

test("a secret scan failure blocks submission and delivery meets Light/Dark accessibility checks", async ({ page }) => {
  await claimAndOpen(page, fixture.ids.partner, blocked.opaqueSlug);
  const scan = async () => {
    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("banner").getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const target of await page.locator("main a, main button, main input").all()) {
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
  await register(page, "2");
  await expect(page.getByText("Failed", { exact: true })).toBeVisible();
  await expect(page.getByText(/Remove the flagged credentials/)).toBeVisible();
  await expect(page.getByRole("button", { name: submitLabel })).toBeDisabled();
  await scan();
  const sync = page.getByRole("button", { name: "Sync pull request" });
  await sync.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(sync).toBeFocused();
  expect(await sync.evaluate(node => getComputedStyle(node).outlineWidth)).toBe("3px");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Pull request checks synced.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: submitLabel })).toBeDisabled();
});
