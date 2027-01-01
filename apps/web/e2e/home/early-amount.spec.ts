import assert from "node:assert/strict";
import { test } from "node:test";

import { COINS, openHome } from "../lib/home.ts";

const ACCOUNT = "**/api/social/me";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: an amount typed before the page knows who is signed in stays when the account arrives`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, path: `/coin/${encodeURIComponent(COINS.AUG!.coinType)}`, reducedMotion: true });
    const asked = Promise.withResolvers<void>();
    const known = Promise.withResolvers<void>();
    t.after(() => known.resolve());
    await page.route(ACCOUNT, async (route) => {
      asked.resolve();
      await known.promise;
      await route.fallback();
    });
    await page.reload({ waitUntil: "commit" });
    if (frame === "phone") await page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Sell", exact: true }).tap({ timeout: 60_000 });
    const form = frame === "phone" ? page.getByRole("dialog").last() : page.locator('section[aria-label="Trade"]');
    if (frame === "desktop") await form.getByRole("tab", { name: "Sell", exact: true }).click({ timeout: 60_000 });
    const amount = form.getByRole("textbox").first();
    await amount.fill("1.5");
    await asked.promise;
    const trade = form.locator("[data-trade]").filter({ visible: true });
    assert.equal(await trade.getAttribute("aria-disabled"), "true", "nothing can be pressed yet");
    const answered = page.waitForResponse(ACCOUNT);
    known.resolve();
    await answered;
    // The wallet's own balance on the form is the sign that the account is in it.
    await form.getByText(/^Balance\s+[\d,.]+/).first().waitFor({ timeout: 30_000 });
    assert.equal(await amount.inputValue(), "1.5");
    assert.equal(await amount.evaluate((field) => field === document.activeElement), true, "the cursor stays in the field");
    assert.equal(await form.getByRole("tab", { name: "Sell", exact: true }).getAttribute("aria-selected"), "true");
  });
}
