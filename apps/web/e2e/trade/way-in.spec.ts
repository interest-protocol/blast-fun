/** The ways into the Trade page: a phone's bottom bar and a computer's side menu. The Swap key keeps its window everywhere. */
import assert from "node:assert/strict";
import test from "node:test";

import { eventually, openHome } from "../lib/home.ts";

for (const signedIn of [false, true]) {
  const who = signedIn ? "signed in" : "signed out";

  test(`phone, ${who}: the bar's second icon opens the Trade page and marks it`, async (t) => {
    const { page } = await openHome(t, { frame: "phone", signedIn });
    const trade = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Trade", exact: true }).filter({ visible: true });
    const before = await trade.boundingBox();
    await trade.tap();
    await page.waitForURL("**/trade");
    await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
    await eventually(async () => await trade.getAttribute("aria-current") === "page", "Trade is the current tab");
    assert.deepEqual(await trade.boundingBox(), before, "the icon stays under the thumb");
    assert.equal(await page.getByRole("dialog").filter({ visible: true }).count(), 0, "no window over the page");
    if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/way-in-phone-${signedIn}.png` });
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true }).filter({ visible: true }).tap();
    await page.waitForURL((url) => url.pathname === "/");
  });

  test(`desktop, ${who}: the menu opens the Trade page`, async (t) => {
    const { page } = await openHome(t, { frame: "desktop", signedIn });
    const trade = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Trade", exact: true });
    await trade.click();
    await page.waitForURL("**/trade");
    await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
    await eventually(async () => await trade.getAttribute("aria-current") === "page", "Trade is the current page");
    if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/way-in-desktop-${signedIn}.png` });
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/");
    await page.locator("a[href^='/coin/']").first().waitFor();
    // Signed out, the key asks to sign in, as before.
    if (!signedIn) return;
    const swap = page.getByRole("dialog", { name: "Swap", exact: true });
    await eventually(async () => {
      await page.keyboard.press("s");
      return swap.isVisible();
    }, "S opens the swap window");
  });
}
