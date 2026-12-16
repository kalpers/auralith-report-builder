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
  // The header can still say "Saved" just before a save starts, so wait for the save that holds the move.
  const saved = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === "PUT" && response.ok() && /"category":\[[^\]]*"column":"channel"/.test(request.postData() ?? "");
  });
  await drag(page, legend.getByTitle("Channel"), axis);
  await expect(axis).toContainText("Channel");
  await expect(legend).not.toContainText("Channel");

  await saved;
  await page.reload();
  await expect(visual).toHaveCount(1);
  await visual.click();
  await expect(axis).toContainText("Channel");
});
