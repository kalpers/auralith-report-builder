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
  await expect(page.getByRole("status")).toContainText("3 tables can be read");

  // Tickets only say which department they belong to once the tables are linked.
  await page.getByRole("link", { name: "Table links in Help desk" }).click();
  await page.getByRole("button", { name: "Link two tables" }).click();
  const form = page.getByRole("form", { name: "Link two tables" });
  const link = async (from: string, to: string) => {
    await form.getByLabel("Many rows of").selectOption(from);
    await form.getByLabel("match one row of").selectOption(to);
    await form.getByLabel("where the column").selectOption("topic");
    await form.getByLabel("equals the column").selectOption("topic");
    await form.getByRole("button", { name: "Link", exact: true }).click();
  };
  await link("support.departments", "support.tickets");
  await expect(form.getByRole("alert")).toContainText("Several rows of support.tickets have the same topic");
  await link("support.tickets", "support.departments");
  await expect(page.getByRole("status")).toContainText("4,200 of 4,200 rows in support.tickets have a match.");
  await expect(page.getByText("Each query checks that these values don't repeat in support.departments.")).toBeVisible();

  await page.getByRole("link", { name: "Reports" }).click();
  await page.getByLabel("Data from").selectOption("Help desk");
  await page.getByRole("button", { name: "New report" }).click();
  const fields = page.getByRole("complementary", { name: "Fields" });
  await expect(fields).toContainText("Help desk");
  await expect(fields).toContainText("Tickets");
  await expect(fields).not.toContainText("Marketing spend");
  await page.getByRole("textbox", { name: "Describe a visual" }).fill("tickets by department");
  await page.getByRole("button", { name: "Add to the page" }).click();
  await expect(page.locator("[data-visual]")).toHaveCount(1);
  await expect(page.locator("[data-visual]").getByRole("img").first()).toBeVisible();
  await expect(page.getByText("no link leads")).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "All reports" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Untitled report" })).toContainText("Data from Help desk");
  await openReport(page, "Furniture sales");
  await expect(page.getByRole("region", { name: "Revenue", exact: true })).toContainText("$62.8M");

  await page.getByRole("link", { name: "All reports" }).click();
  await page.getByRole("link", { name: "Databases" }).click();
  await expect(page.getByRole("button", { name: "Remove Help desk" })).toBeDisabled();
});
