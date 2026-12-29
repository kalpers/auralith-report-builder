import { loadEnvConfig } from "@next/env";
import { expect, test } from "@playwright/test";

import { openReport, signIn } from "./helpers";

test("a second database is added, and a report on it keeps to its own fields", async ({ page }) => {
  const reader = new URL(loadEnvConfig(process.cwd()).combinedEnv.DATA_DATABASE_URL!);
  await signIn(page);
  await expect(page.getByLabel("Data from")).toHaveCount(0);
  await page.getByRole("link", { name: "Databases" }).click();
  await page.getByRole("button", { name: "Add a database" }).click();
  await page.getByLabel("Kind").selectOption("SQL Server");
  await expect(page.getByLabel("Port")).toHaveValue("1433");
  await page.getByLabel("Kind").selectOption("PostgreSQL");
  await expect(page.getByLabel("Port")).toHaveValue("5432");
  await page.getByLabel("Name", { exact: true }).fill("Help desk");
  await page.getByLabel("Server", { exact: true }).fill(reader.hostname);
  await page.getByLabel("Port").fill(reader.port);
  await page.getByLabel("Database", { exact: true }).fill("sample_support");
  await page.getByLabel("User").fill(decodeURIComponent(reader.username));
  await expect(page.getByLabel("Keep answers for")).toHaveValue("5");
  await page.getByLabel("Keep answers for").selectOption("15 minutes");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The server refused this user name and password.")).toBeVisible();
  await page.getByLabel("Password").fill(decodeURIComponent(reader.password));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("3 tables can be read");
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Keep answers for")).toHaveValue("15");
  await page.getByRole("button", { name: "Cancel" }).click();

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
  await form.getByRole("checkbox", { name: "Ignore empty text" }).check();
  await link("support.tickets", "support.departments");
  await expect(page.getByText("topic = topic, ignoring empty text")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("4,200 of 4,200 rows in support.tickets have a match.");
  await expect(page.getByText("Each query checks that these values don't repeat in support.departments.")).toBeVisible();

  // Fields get names that people understand, also on two tables at once.
  await page.getByRole("link", { name: "All databases" }).click();
  await page.getByRole("link", { name: "Field names in Help desk" }).click();
  const table = page.getByRole("combobox", { name: "Table" });
  await table.selectOption("support.departments");
  await page.getByLabel("Name for department", { exact: true }).fill("Team in charge");
  await table.selectOption("support.tickets");
  await page.getByLabel("Name for priority", { exact: true }).fill("Topic");
  await page.getByLabel("Description of hours_to_solve").fill("From the first message to the answer");
  await page.getByLabel("Hide rating").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("form").getByRole("alert")).toContainText('priority and topic would both be called "Topic"');
  await page.getByLabel("Name for priority", { exact: true }).fill("");
  await expect(page.getByText("3 unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 3 changes.");
  await page.reload();
  await page.getByRole("combobox", { name: "Table" }).selectOption("support.tickets");
  await expect(page.getByLabel("Hide rating")).toBeChecked();

  await page.getByRole("link", { name: "Reports" }).click();
  await page.getByLabel("Data from").selectOption("Help desk");
  await page.getByRole("button", { name: "New report" }).click();
  const fields = page.getByRole("complementary", { name: "Fields" });
  await expect(fields).toContainText("Help desk");
  await expect(fields).toContainText("Tickets");
  await expect(fields).not.toContainText("Marketing spend");
  await fields.getByText("Tickets", { exact: true }).click();
  await expect(fields.getByRole("button", { name: "Hours to solve" })).toHaveAttribute("title", /From the first message to the answer\. In the database: hours_to_solve\./);
  await expect(fields.getByRole("button", { name: "Rating" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Describe a visual" }).fill("tickets by team in charge");
  await page.getByRole("button", { name: "Add to the page" }).click();
  await expect(page.locator("[data-visual]")).toHaveCount(1);
  await expect(page.locator("[data-visual]").getByRole("img").first()).toBeVisible();
  await expect(page.getByText("no link leads")).toHaveCount(0);
  await expect(page.locator("[data-visual]")).toContainText("Number of tickets by team in charge");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "All reports" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Untitled report" })).toContainText("Data from Help desk");
  await openReport(page, "Furniture sales");
  await expect(page.getByRole("region", { name: "Revenue", exact: true })).toContainText("$62.8M");

  await page.getByRole("link", { name: "All reports" }).click();
  await page.getByRole("link", { name: "Databases" }).click();
  await expect(page.getByRole("button", { name: "Remove Help desk" })).toBeDisabled();
});
