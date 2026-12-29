import { expect, test } from "@playwright/test";

import { drag, signIn } from "./helpers";

test("builds a visual by dragging, moves a field between boxes, and keeps it", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "New report" }).click();
  await expect(page.getByText("Drag a field here")).toBeVisible();

  const fields = page.getByRole("complementary", { name: "Fields" });
  const field = (name: string) => fields.getByRole("button", { name, exact: true });
  await fields.getByText("Regions", { exact: true }).click();
  await fields.getByText("Channels", { exact: true }).click();
  await fields.getByText("Order items", { exact: true }).click();

  await drag(page, field("Region"), page.getByText("Drag a field here"));
  const visual = page.locator("[data-visual]");
  await expect(visual).toHaveCount(1);
  await drag(page, field("Quantity"), visual);

  const axis = page.getByRole("list", { name: "Axis" });
  const legend = page.getByRole("list", { name: "Legend" });
  await expect(axis).toContainText("Region");
  await expect(page.getByRole("list", { name: "Values" })).toContainText("Total quantity");

  await drag(page, field("Channel"), legend);
  await expect(legend).toContainText("Channel");
  const status = page.getByRole("status").filter({ hasText: /Saved|Saving/ });
  await expect(status).toHaveText("Saved");
  await drag(page, legend.getByTitle("Channel"), axis);
  // At once, not only when the change is sent a moment later.
  await expect(status).toHaveText("Saving", { timeout: 300 });
  await expect(axis).toContainText("Channel");
  await expect(legend).not.toContainText("Channel");

  await expect(status).toHaveText("Saved");
  await page.reload();
  await expect(visual).toHaveCount(1);
  await visual.click();
  await expect(axis).toContainText("Channel");
});

test("copies a report from the list and from the report itself", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "New report" }).click();
  const name = page.getByLabel("Report name");
  await name.fill("Copy me");
  await name.press("Enter");
  const copy = page.getByRole("button", { name: "Make a copy of this report" });
  // It waits until the new name is saved.
  await copy.click();
  await expect(name).toHaveValue("Copy me copy");

  await page.getByRole("link", { name: "All reports" }).click();
  await page.getByRole("button", { name: "Copy Copy me copy", exact: true }).click();
  await expect(name).toHaveValue("Copy me copy copy");
  await page.getByRole("link", { name: "All reports" }).click();
  await expect(page.getByRole("link", { name: /^Copy me/ })).toHaveCount(3);
});
