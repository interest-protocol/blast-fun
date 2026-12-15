import type { Page } from "playwright-core";

export async function openQuickBuySettings(page: Page) {
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Quick Buy Settings" }).click();
  await page.getByRole("heading", { name: "Quick Buy Settings", exact: true }).waitFor();
  return page;
}
