import { readFileSync } from "node:fs";

import { loadEnvConfig } from "@next/env";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

import { testDatabaseUrl } from "../database";
import { signIn } from "./helpers";
import { E2E_DATABASE, ERROR_LOG } from "./settings";

test("a page that fails shows a code that is in the log, and can be tried again", async ({ page }) => {
  await signIn(page);
  const sql = postgres(testDatabaseUrl(loadEnvConfig(process.cwd()).combinedEnv.APP_DATABASE_URL!, E2E_DATABASE), { max: 1 });
  try {
    // A report without pages can't be listed.
    await sql`insert into reports (name, definition, owner_id) select 'Broken', '{}', id from users where role = 'admin'`;
    await page.reload();
    await expect(page.getByRole("heading", { name: "This page couldn't be shown" })).toBeVisible();
    const code = await page.getByRole("alert").locator("code").innerText();
    await expect.poll(() => readFileSync(ERROR_LOG, "utf8")).toContain(`[${code}] GET /`);
  } finally {
    await sql`delete from reports where name = 'Broken'`;
    await sql.end();
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
});
