/** The ways into the Portfolio page: a phone's bottom bar and a computer's side menu. The Swap key keeps its window everywhere, and the quick portfolio has its button. */
import assert from "node:assert/strict";
import test from "node:test";

import { BASE_URL, eventually, openHome } from "../lib/home.ts";
import { COINS } from "../stub/board.ts";

for (const signedIn of [false, true]) {
  const who = signedIn ? "signed in" : "signed out";

  test(`phone, ${who}: the bar's second icon opens the Portfolio page and marks it`, async (t) => {
    const { page } = await openHome(t, { frame: "phone", signedIn });
    const trade = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Portfolio", exact: true }).filter({ visible: true });
    const before = await trade.boundingBox();
    await trade.tap();
    await page.waitForURL("**/portfolio");
    await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
    await eventually(async () => await trade.getAttribute("aria-current") === "page", "Portfolio is the current tab");
    assert.deepEqual(await trade.boundingBox(), before, "the icon stays under the thumb");
    assert.equal(await page.getByRole("dialog").filter({ visible: true }).count(), 0, "no window over the page");
    if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/way-in-phone-${signedIn}.png` });
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true }).filter({ visible: true }).tap();
    await page.waitForURL((url) => url.pathname === "/");
  });

  test(`desktop, ${who}: the menu opens the Portfolio page`, async (t) => {
    const { page } = await openHome(t, { frame: "desktop", signedIn });
    const trade = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Portfolio", exact: true });
    await trade.click();
    await page.waitForURL("**/portfolio");
    await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
    await eventually(async () => await trade.getAttribute("aria-current") === "page", "Portfolio is the current page");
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
    await page.keyboard.press("Escape");
    await swap.waitFor({ state: "hidden" });
    assert.equal(await trade.getAttribute("title"), "Portfolio (C)");
    await page.keyboard.press("c");
    await page.waitForURL("**/portfolio");
    // Off Home the key works too, and on its own page it changes nothing.
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Leaderboard" }).click();
    await page.waitForURL("**/leaderboard");
    await eventually(async () => await trade.getAttribute("title") === "Portfolio (C)", "the menu names the key off Home too");
    await page.keyboard.press("c");
    await page.waitForURL("**/portfolio");
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: Portfolio's Swap opens the swap window in its place`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true });
    await page.locator(frame === "phone" ? ".mp" : '[data-header-balance="ready"]').first().click({ timeout: 20_000 });
    const portfolio = page.locator(frame === "phone" ? "#wl-sheet" : "#pf-sheet");
    await portfolio.waitFor();
    const swap = portfolio.getByRole("button", { name: "Swap", exact: true });
    await swap.waitFor();
    // Let the sheet finish coming in.
    await page.waitForTimeout(500);
    if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/portfolio-swap-${frame}.png` });
    await swap.click();
    await portfolio.waitFor({ state: "hidden" });
    await page.getByRole("dialog", { name: "Swap", exact: true }).waitFor({ timeout: 15_000 });
  });
}

test("desktop: an old /trade link leads to the same coin at the page's own address", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const query = `?${new URLSearchParams({ coin: COINS.AUG!.coinType })}`;
  await page.goto(`${BASE_URL}/trade${query}`, { timeout: 60_000 });
  const { pathname, searchParams } = new URL(page.url());
  assert.deepEqual([pathname, searchParams.get("coin")], ["/portfolio", COINS.AUG!.coinType]);
  await page.locator("section[aria-label='Selected']").getByRole("heading", { name: /AUG/ }).waitFor({ timeout: 60_000 });
  assert.match(await page.title(), /^Portfolio/);
});
