import type { Page } from "playwright-core";

export async function openQuickBuySettings(page: Page) {
  await page.locator("button[data-header-profile]:visible").click();
  await page.getByRole("menuitem", { name: "Buy preset" }).click();
  await page.getByRole("heading", { name: "Buy preset", exact: true }).waitFor();
  return page;
}
