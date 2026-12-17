import { expect, test } from "@playwright/test";

import { openReport, printAllPages, signIn } from "./helpers";

test("a row rule limits what one person sees, and the report says so", async ({ page, browser }) => {
  await signIn(page);
  await page.getByRole("link", { name: "People" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Rosa Regional");
  await page.getByLabel("Email address").fill("rosa@example.test");
  await page.getByRole("button", { name: "Invite" }).click();
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();
  await page.getByRole("link", { name: "Reports" }).click();
  await openReport(page, "Furniture sales");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Add a person").selectOption({ label: "Rosa Regional (rosa@example.test)" });
  await expect(page.getByRole("button", { name: "Stop sharing with Rosa Regional" })).toBeVisible();

  await page.goto("/databases");
  await page.getByRole("link", { name: "Row rules in sample_sales" }).click();
  await page.getByRole("button", { name: "Add a rule" }).click();
  const form = page.getByRole("form", { name: "Add a rule" });
  await form.getByLabel("Person").selectOption({ label: "Rosa Regional (rosa@example.test)" });
  await form.getByLabel("Only sees rows by").selectOption('["sales.regions","region"]');
  await expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
  await form.getByLabel("West", { exact: true }).check();
  await expect(form.getByRole("paragraph").filter({ hasText: "Limited to those values:" })).toContainText("Order items");
  await form.getByLabel("Products").check();
  await form.getByLabel("Calendar").check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Saved the rule for Rosa Regional.");
  const rule = page.getByRole("listitem").filter({ hasText: "Rosa Regional" });
  await expect(rule).toContainText("Regions: Region is West");
  await expect(rule).toContainText("Not on their own: Channels.");

  const rosa = await (await browser.newContext()).newPage();
  await rosa.goto(link);
  await rosa.getByLabel("New password (at least 12 characters)").fill("green kettle on the hill");
  await rosa.getByLabel("The same password again").fill("green kettle on the hill");
  await rosa.getByRole("button", { name: "Save and sign in" }).click();
  await openReport(rosa, "Furniture sales");
  const note = rosa.getByText("Your account only sees part of this data").first();
  const revenue = rosa.getByRole("region", { name: "Revenue", exact: true });
  await expect(note).toBeVisible();
  await expect(revenue).toContainText(/\$[\d.]+M/);
  await expect(revenue).not.toContainText("$62.8M");
  for (const sheet of await printAllPages(rosa)) expect(sheet).toContain("totals can differ from what others see");

  // Widening a rule, and then removing it.
  await rule.getByRole("button", { name: "Change the rule" }).click();
  const change = page.getByRole("form", { name: "Change the rule for Rosa Regional" });
  await expect(change.getByLabel("West", { exact: true })).toBeChecked();
  await change.getByLabel("North", { exact: true }).check();
  await change.getByRole("button", { name: "Save" }).click();
  await expect(rule).toContainText("West, North");
  page.on("dialog", (dialog) => void dialog.accept());
  await rule.getByRole("button", { name: "Remove the rule" }).click();
  await expect(page.getByText("No rules yet.")).toBeVisible();
  await rosa.reload();
  await expect(revenue).toContainText("$62.8M");
  await expect(note).toHaveCount(0);
  await rosa.context().close();
});
