import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { openReport, printAllPages, signIn } from "./helpers";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await openReport(page, "Furniture sales");
});

test("CSV values are written like the screen, to the cent", async ({ page }) => {
  await page.getByRole("button", { name: "Options for Revenue by category, then product" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download as CSV" }).click();
  const text = await readFile(await (await download).path(), "utf8");
  expect(text).toMatch(/\r\nSeating,"\$\d{1,3}(,\d{3})+\.\d\d"/);
});

test("printing on upright paper keeps the designed layout", async ({ page }) => {
  const box = async (name: string) => page.getByRole("region", { name, exact: true }).boundingBox();
  const sideBySide = async () => {
    const [first, second] = [await box("Revenue"), await box("Orders")];
    // There is no box while the layout is changing over.
    return first !== null && second !== null && Math.abs(first.y - second.y) < 1 && second.x > first.x + first.width;
  };

  // A4 upright is narrower than the phone layout's limit. On screen it stacks, on paper it must not.
  await page.setViewportSize({ width: 794, height: 1123 });
  await expect.poll(sideBySide).toBe(false);
  await page.emulateMedia({ media: "print" });
  await expect.poll(sideBySide).toBe(true);
});

test("printing from a narrow window draws the designed layout, charts included", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  // The bar labels show once the chart has its data.
  await expect(page.getByRole("region", { name: "Revenue by category, then product" }).getByRole("img").first()).toContainText("Seating");
  // What the browser does just before it draws the paper.
  const drawn = await page.evaluate(() => {
    dispatchEvent(new Event("beforeprint"));
    const chart = document.querySelector('section[aria-label="Revenue by category, then product"] [role="img"]')!;
    // Filled shapes only, which leaves out the grid. Sizes are the chart's own, whatever the page is scaled to.
    const filled = [...chart.querySelectorAll("path")].filter((path) => !["none", "transparent", null].includes(path.getAttribute("fill")));
    const bars = filled.map((path) => path.getBBox().width);
    return { sheet: Boolean(document.querySelector(".print-sheet")), widest: Math.max(0, ...bars) };
  });
  expect(drawn.sheet).toBe(true);
  expect(drawn.widest).toBeGreaterThan(100);
});

test("a table too long for its visual is shrunk to print whole", async ({ page }) => {
  // The sample's margin matrix is a row or so taller than its visual.
  const box = page.getByRole("region", { name: "Gross margin" }).locator("[data-fit]");
  await expect(box.getByRole("row", { name: /Storage/ })).toBeAttached();
  const hidden = () => box.evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(await hidden()).toBeGreaterThan(0);

  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  expect(await hidden()).toBeLessThanOrEqual(0);
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  expect(await hidden()).toBeGreaterThan(0);
});

test("prints every page, each with its data, and goes back to the report", async ({ page }) => {
  const sheets = await printAllPages(page);
  expect(sheets).toHaveLength(2);
  expect(sheets[0]).toContain("$62.8M");
  expect(sheets[1]).toContain("Spend and revenue together");
  expect(sheets[1]).toContain("$31.57");
  expect(sheets.join()).not.toContain("Loading");
  await expect(page.getByRole("region", { name: "Revenue", exact: true })).toBeVisible();
  await expect(page.locator(".print-sheet")).toHaveCount(1);
});
