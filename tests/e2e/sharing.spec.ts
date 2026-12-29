import { expect, test } from "@playwright/test";

import { openReport, printAllPages, signIn } from "./helpers";

test("a wrong password is refused", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill("ada@example.test");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("The email address or password is wrong.")).toBeVisible();
});

test("an invited viewer sees a report only once it is shared, and can't change it", async ({ page, browser }) => {
  await signIn(page);
  await page.getByRole("link", { name: "People" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Vera Viewer");
  await page.getByLabel("Email address").fill("vera@example.test");
  await page.getByRole("button", { name: "Invite" }).click();
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();

  const viewer = await (await browser.newContext()).newPage();
  await viewer.goto(link);
  await viewer.getByLabel("New password (at least 12 characters)").fill("green kettle on the hill");
  await viewer.getByLabel("The same password again").fill("green kettle on the hill");
  await viewer.getByRole("button", { name: "Save and sign in" }).click();
  await expect(viewer.getByText("No reports have been shared with you yet.")).toBeVisible();

  await page.getByRole("link", { name: "Reports" }).click();
  await openReport(page, "Furniture sales");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Add a person").selectOption({ label: "Vera Viewer (vera@example.test)" });
  await expect(page.getByRole("button", { name: "Stop sharing with Vera Viewer" })).toBeVisible();

  await viewer.reload();
  await openReport(viewer, "Furniture sales");
  await expect(viewer.getByRole("region", { name: "Revenue", exact: true })).toContainText("$62.8M");
  await expect(viewer.getByRole("complementary", { name: "Fields" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Share" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Make a copy of this report" })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Options for Revenue by region" }).click();
  await expect(viewer.getByRole("menuitem", { name: "Download as CSV" })).toBeVisible();
  await expect(viewer.getByRole("menuitem", { name: "Show the SQL" })).toHaveCount(0);

  // A viewer's queries name the page they are for, so pages they aren't looking at must name their own.
  await viewer.keyboard.press("Escape");
  const sheets = await printAllPages(viewer);
  expect(sheets[1]).toContain("$31.57");
  expect(sheets[1]).toContain("$340,085");

  expect((await viewer.goto("/people"))!.status()).toBe(404);
  await viewer.context().close();
});
