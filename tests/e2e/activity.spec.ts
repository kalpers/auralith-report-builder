import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";
import { ADMIN } from "./settings";

test("administrators can see and search who did what, and others can't", async ({ page, browser }) => {
  await signIn(page);
  await page.getByRole("link", { name: "People" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Wim Watcher");
  await page.getByLabel("Email address").fill("wim@example.test");
  await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("builder");
  await page.getByRole("button", { name: "Invite" }).click();
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();

  await page.getByRole("link", { name: "Activity" }).click();
  const entry = page.getByRole("listitem").filter({ hasText: "Invited Wim Watcher (wim@example.test) as Builder." });
  await expect(entry).toContainText(`${ADMIN.name} (${ADMIN.email})`);
  // In the reader's own time, not the server's UTC.
  await expect(entry.locator("time")).not.toContainText("UTC");
  await page.getByLabel("About").selectOption({ label: "Signing in" });
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Signed in." }).first()).toBeVisible();
  await expect(entry).toHaveCount(0);
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(page.getByLabel("About")).toHaveValue("");
  await page.getByLabel("Find a person or a word").fill("WIM@example");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await page.goto("/activity?kind=nonsense&before=1");
  await expect(entry).toBeVisible();

  const wim = await (await browser.newContext()).newPage();
  await wim.goto(link);
  await wim.getByLabel("New password (at least 12 characters)").fill("green kettle on the hill");
  await wim.getByLabel("The same password again").fill("green kettle on the hill");
  await wim.getByRole("button", { name: "Save and sign in" }).click();
  await expect(wim.getByRole("heading", { name: "Reports" })).toBeVisible();
  await expect(wim.getByRole("link", { name: "Activity" })).toHaveCount(0);
  expect((await wim.goto("/activity"))!.status()).toBe(404);
  await expect(wim.getByText("Invited")).toHaveCount(0);
  await wim.context().close();
});
