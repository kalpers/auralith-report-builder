import { expect, test } from "@playwright/test";

import { openReport, signIn } from "./helpers";

test("a report says when its numbers were read, keeps them when it is opened again, and refreshes them", async ({ page }) => {
  await signIn(page);
  const readAt = async (action: () => Promise<unknown>) => {
    const [response] = await Promise.all([page.waitForResponse((item) => item.url().endsWith("/api/query")), action()]);
    return { asked: response.request().postDataJSON() as { maxAge?: number }, at: ((await response.json()) as { readAt: string }).readAt };
  };
  // Every visual has its own time, so this follows one question.
  const card = page.getByRole("region", { name: "Revenue", exact: true });
  const times = new Map<string, string[]>();
  page.on("response", async (response) => {
    if (!response.url().endsWith("/api/query") || !response.ok()) return;
    const key = JSON.stringify({ ...(response.request().postDataJSON() as object), maxAge: undefined });
    const { readAt: at } = (await response.json()) as { readAt: string };
    times.set(key, [...(times.get(key) ?? []), at]);
  });

  await openReport(page, "Furniture sales");
  await expect(card).toContainText("$62.8M");
  await expect(page.getByText(/^Numbers from \d/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const first = new Map(times);

  await page.getByRole("link", { name: "All reports" }).click();
  await openReport(page, "Furniture sales");
  await expect(card).toContainText("$62.8M");
  await page.waitForLoadState("networkidle");
  await expect.poll(() => [...first.keys()].every((key) => times.get(key)!.length === 2)).toBe(true);
  for (const [again, once] of times.values()) expect(once).toBe(again);

  const { asked } = await readAt(() => page.getByRole("button", { name: "Refresh the numbers" }).click());
  expect(asked.maxAge).toBeLessThan(2000);
  await expect.poll(() => [...first.keys()].every((key) => times.get(key)!.length === 3)).toBe(true);
  for (const [, before, after] of times.values()) expect(after! > before!).toBe(true);
  await expect(card).toContainText("$62.8M");
});
