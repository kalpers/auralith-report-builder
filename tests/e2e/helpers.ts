import { expect, type Locator, type Page } from "@playwright/test";

import { ADMIN } from "./settings";

export async function signIn(page: Page, email = ADMIN.email, password = ADMIN.password) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
}

export async function openReport(page: Page, name: string) {
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/reports\//);
}

/** Drags with the mouse, in steps, as a person would. */
export async function drag(page: Page, from: Locator, to: Locator) {
  const middle = async (item: Locator) => {
    await item.scrollIntoViewIfNeeded();
    const box = (await item.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...(await middle(from)));
  await page.mouse.down();
  await page.mouse.move(...(await middle(to)), { steps: 12 });
  // On a busy computer the release can come before the page has seen the last move. The drop would then count where the mouse was before.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
  await page.mouse.up();
}

/** Prints all pages, and returns the text of each sheet as it was when the print window would open. */
export async function printAllPages(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    window.print = () => {
      dispatchEvent(new Event("beforeprint"));
      document.body.dataset.printed = JSON.stringify([...document.querySelectorAll(".print-sheet")].map((sheet) => sheet.textContent));
      dispatchEvent(new Event("afterprint"));
    };
  });
  await page.getByRole("button", { name: "Print or save as PDF" }).click();
  await page.getByRole("menuitem", { name: /^All \d+ pages$/ }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", /./);
  return JSON.parse((await page.locator("body").getAttribute("data-printed"))!) as string[];
}
