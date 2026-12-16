import { loadEnvConfig } from "@next/env";
import { expect, test } from "@playwright/test";

import { openReport, signIn } from "./helpers";

test("a second database is added, and a report on it keeps to its own fields", async ({ page }) => {
  const reader = new URL(loadEnvConfig(process.cwd()).combinedEnv.DATA_DATABASE_URL!);
  await signIn(page);
  await expect(page.getByLabel("Data from")).toHaveCount(0);
  await page.getByRole("link", { name: "Databases" }).click();
  await page.getByRole("button", { name: "Add a database" }).click();
  await page.getByLabel("Name").fill("Help desk");
  await page.getByLabel("Server", { exact: true }).fill(reader.hostname);
  await page.getByLabel("Port").fill(reader.port);
  await page.getByLabel("Database", { exact: true }).fill("sample_support");
  await page.getByLabel("User").fill(decodeURIComponent(reader.username));
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The server refused this user name and password.")).toBeVisible();
  await page.getByLabel("Password").fill(decodeURIComponent(reader.password));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("2 tables can be read");

  await page.getByRole("link", { name: "Reports" }).click();
  await page.getByLabel("Data from").selectOption("Help desk");
  await page.getByRole("button", { name: "New report" }).click();
  const fields = page.getByRole("complementary", { name: "Fields" });
  await expect(fields).toContainText("Help desk");
  await expect(fields).toContainText("Tickets");
  await expect(fields).not.toContainText("Marketing spend");
  await page.getByRole("textbox", { name: "Describe a visual" }).fill("tickets by priority");
  await page.getByRole("button", { name: "Add to the page" }).click();
  await expect(page.locator("[data-visual]")).toHaveCount(1);
  await expect(page.locator("[data-visual]").getByRole("img").first()).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "All reports" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Untitled report" })).toContainText("Data from Help desk");
  await openReport(page, "Furniture sales");
  await expect(page.getByRole("region", { name: "Revenue", exact: true })).toContainText("$62.8M");

  await page.getByRole("link", { name: "All reports" }).click();
  await page.getByRole("link", { name: "Databases" }).click();
  await expect(page.getByRole("button", { name: "Remove Help desk" })).toBeDisabled();
});
