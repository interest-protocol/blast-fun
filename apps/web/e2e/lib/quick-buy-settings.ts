import type { Page } from "playwright-core";

export async function openQuickBuySettings(page: Page) {
  await page.locator("button[data-header-profile]:visible").click();
  await page.getByRole("menuitem", { name: "Quick Buy Settings" }).click();
  await page.getByRole("heading", { name: "Quick Buy Settings", exact: true }).waitFor();
  return page;
}
