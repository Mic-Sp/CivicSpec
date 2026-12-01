import { defineConfig } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";

loadEnvConfig(process.cwd());
// Isolate test-server sessions/throttle keys from other development app instances.
process.env.CIVICSPEC_BROWSER_AUTH_SECRET ??= randomBytes(48).toString("base64url");
process.env.CIVICSPEC_BROWSER_WEBHOOK_SECRET ??= randomBytes(48).toString("base64url");

process.env.CIVICSPEC_GITHUB_FIXTURE_FILE ??= `/tmp/civicspec-github-${randomBytes(12).toString("hex")}.json`;
writeFileSync(process.env.CIVICSPEC_GITHUB_FIXTURE_FILE, JSON.stringify({ repos: [] }));

export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: "test-results/auth",
  use: {
    baseURL: "http://127.0.0.1:3196",
    browserName: "chromium",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3196",
    url: "http://127.0.0.1:3196/api/health",
    reuseExistingServer: false,
    env: { APP_URL: "http://127.0.0.1:3196", AUTH_SECRET: process.env.CIVICSPEC_BROWSER_AUTH_SECRET, AI_PROVIDER: "disabled",
      CIVICSPEC_LOCAL_BUILDER_SANDBOX: "1",
      GITHUB_WEBHOOK_SECRET: process.env.CIVICSPEC_BROWSER_WEBHOOK_SECRET,
      GITHUB_APP_ID: "", GITHUB_APP_PRIVATE_KEY: "", GITHUB_DELIVERY_CHECK_APP_ID: "",
      GITHUB_ORG: "synthetic-org", GITHUB_REPOSITORY_READ_TOKEN: "synthetic-test-only-read-token", GITHUB_REVIEW_MAINTAINERS: "synthetic-maintainer",
      CIVICSPEC_GITHUB_FIXTURE_FILE: process.env.CIVICSPEC_GITHUB_FIXTURE_FILE,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(resolve("tests/browser/support/github-fixture.mjs")).href}`,
    },
  },
});
