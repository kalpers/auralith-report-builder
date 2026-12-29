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

test("chooses fields and a filter from a searchable list, with the keyboard", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "New report" }).click();
  await page.getByRole("button", { name: "Bar chart", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Find a field to add" });
  const option = (name: string) => page.getByRole("option", { name, exact: true });
  const list = (name: string) => page.getByRole("list", { name, exact: true });

  const add = page.getByRole("button", { name: "Add a field to Axis" });
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(option("Number of rows")).toHaveCount(0);
  await search.fill("regions");
  // The ID comes up in a search, but isn't where it starts.
  await expect(option("ID")).toBeVisible();
  await expect(option("Region")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(option("Country")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(list("Axis")).toContainText("Region");

  // A field that is there already can't be added twice, and Escape leaves everything as it was.
  await page.keyboard.press("Enter");
  await search.fill("regions region");
  await expect(page.getByRole("option", { name: "Region Already here" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(page.locator("[data-visual]")).toHaveCount(1);

  await page.getByRole("button", { name: "Add a field to Values" }).click();
  await search.fill("rows orders");
  await option("Number of rows").click();
  await expect(list("Values")).toContainText("Number of orders");
  await expect(page.locator("[data-visual]").getByRole("img").first()).toContainText("West");

  await page.getByRole("button", { name: "Add a filter on this visual" }).click();
  await search.fill("channel");
  await option("Channel").first().click();
  await expect(page.getByRole("button", { name: "Remove the Channel filter" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /Saved|Saving/ })).toHaveText("Saved");
});

test("filters by a group where one match is enough", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "New report" }).click();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Find a field to add" });
  const pick = async (button: string, field: string) => {
    await page.getByRole("button", { name: button }).click();
    await search.fill(field);
    await page.keyboard.press("Enter");
  };
  await pick("Add a field to Columns", "region");
  await pick("Add a field to Columns", "channel");
  await pick("Add a field to Values", "rows orders");
  const rows = page.locator("[data-visual]").locator("tbody tr");
  await expect(rows).toHaveCount(12);

  await page.getByRole("button", { name: 'Add "any of these" to this visual' }).click();
  const group = page.getByRole("group", { name: "Any of these" });
  await pick("Add a filter to this group", "region");
  await group.getByRole("checkbox", { name: "West" }).check();
  await expect(rows).toHaveCount(3);
  // The second field changes nothing until something is chosen.
  const fields = page.getByRole("complementary", { name: "Fields" });
  const channel = fields.getByRole("button", { name: "Channel", exact: true });
  await fields.getByText("Channels", { exact: true }).click();
  // Scrolled to the end, the panel can't scroll by itself while something is dragged near its edge.
  await page.getByRole("button", { name: 'Add "any of these" to this page' }).scrollIntoViewIfNeeded();
  // Between the boxes of the panel, a drop does nothing. It doesn't fall through to the page.
  await drag(page, channel, page.getByRole("heading", { name: "Filters on this page" }));
  await expect(page.locator("[data-visual]")).toHaveCount(1);
  await drag(page, channel, group.getByText("Add another field"));
  await expect(group.getByText("Not used until you choose")).toBeVisible();
  await expect(rows).toHaveCount(3);
  await group.getByText("Channel", { exact: true }).click();
  await group.getByRole("checkbox", { name: "Online" }).check();
  await expect(rows).toHaveCount(6);

  // It is saved with the report.
  await expect(page.getByRole("status").filter({ hasText: /Saved|Saving/ })).toHaveText("Saved");
  await page.reload();
  await expect(rows).toHaveCount(6);
  await rows.first().click();
  await group.getByRole("button", { name: "Remove the Region filter" }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole("button", { name: "Remove this group" }).click();
  await expect(rows).toHaveCount(12);
});
