import { loadEnvConfig } from "@next/env";
import { defineConfig, devices } from "@playwright/test";

import { isCi } from "./src/config/tooling";
import { testDatabaseUrl } from "./tests/database";
import { BASE_URL, DATA_SOURCE_KEY, E2E_DATABASE, ERROR_LOG } from "./tests/e2e/settings";

const { combinedEnv } = loadEnvConfig(process.cwd());

export default defineConfig({
  testDir: "./tests/e2e",
  // Every test shares one database.
  workers: 1,
  forbidOnly: isCi(),
  retries: isCi() ? 2 : 0,
  reporter: "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
  // Locally this drives the installed Edge, so nothing extra is downloaded.
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 }, channel: isCi() ? undefined : "msedge" } }],
  // Needs a built app: `npm run test:e2e` builds it first.
  webServer: {
    command: "npx tsx tests/e2e/prepare.ts && npx next start -H 127.0.0.1 -p 3302",
    url: `${BASE_URL}/sign-in`,
    reuseExistingServer: false,
    env: { APP_DATABASE_URL: testDatabaseUrl(combinedEnv.APP_DATABASE_URL!, E2E_DATABASE), APP_BASE_URL: BASE_URL, ERROR_LOG, DATA_SOURCE_KEY },
  },
});
