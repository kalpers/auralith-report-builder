import { expect, test } from "@playwright/test";

import { openReport, signIn } from "./helpers";

test("a pivot table and a matrix show the same fields in their own layout", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "New report" }).click();
  await expect(page.getByText("Drag a field here")).toBeVisible();
  const fields = page.getByRole("complementary", { name: "Fields" });
  const field = (name: string) => fields.getByRole("button", { name, exact: true });
  for (const table of ["Regions", "Channels", "Products"]) await fields.getByText(table, { exact: true }).click();

  await page.getByRole("button", { name: "Pivot table", exact: true }).click();
  // Clicking adds to the rows first, then to the columns, then to the rows again.
  for (const name of ["Region", "Channel", "Category"]) await field(name).click();
  // The sample's measures belong to its own report.
  await fields.getByText("Order items", { exact: true }).click();
  for (const name of ["Quantity", "Unit price"]) await field(name).click();

  const visual = page.locator("[data-visual]");
  const table = visual.getByRole("table");
  const row = (name: RegExp) => table.getByRole("row", { name });
  await expect(table.locator("thead tr")).toHaveCount(2);
  await expect(table.locator("thead tr").first()).toHaveText("RegionCategoryOnlineRetailWholesale");
  // Every row says its region, and there are no totals.
  await expect(row(/^East/)).toHaveCount(5);
  await expect(row(/Total/)).toHaveCount(1);
  await expect(table.locator("tfoot")).toHaveCount(0);

  await page.getByRole("checkbox", { name: "Show totals" }).check();
  await expect(table.locator("tfoot td")).toHaveCount(8);
  await expect(table.locator("tfoot td").last()).not.toBeEmpty();

  await page.getByRole("button", { name: "Matrix", exact: true }).click();
  await expect(table.locator("thead tr").first()).toHaveText("Region, CategoryOnlineRetailWholesaleTotal");
  const east = row(/^East/);
  await expect(east).toHaveCount(1);
  // The subtotal is there, also when the group is closed.
  await expect(east.locator("td").last()).not.toBeEmpty();
  await expect(row(/^Desks/)).toHaveCount(4);
  await east.getByRole("button", { name: "East" }).click();
  await expect(row(/^Desks/)).toHaveCount(3);
  await expect(east.locator("td").last()).not.toBeEmpty();

  await expect(page.getByRole("status").filter({ hasText: /Saved|Saving/ })).toHaveText("Saved");
  await page.reload();
  await expect(row(/^Desks/)).toHaveCount(4);
});

test("the sample's matrix still shows its totals", async ({ page }) => {
  await signIn(page);
  await openReport(page, "Furniture sales");
  const table = page.getByRole("region", { name: "Gross margin" }).getByRole("table");
  await expect(table.locator("thead")).toHaveText("CategoryEastNorthSouthWestTotal");
  await expect(table.locator("tfoot td").last()).toHaveText(/^\d\d(\.\d)?%$/);
});
