import assert from "node:assert/strict";
import test from "node:test";

import { COINS, openHome } from "../lib/home.ts";

/** The orders line arrives after the account and its wallet. Its place is there before, so the Risk card stays. */
for (const [name, width, height] of [["desktop", 1440, 900], ["tablet", 820, 1024], ["phone", 390, 844]] as const) {
  test(`${name}: the Risk card stands still when a first visitor's orders line arrives`, async (t) => {
    const { page } = await openHome(t, { frame: name === "phone" ? "phone" : "desktop", signedIn: true, path: "/terms", reducedMotion: true });
    await page.setViewportSize({ width, height });
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    t.after(() => release());
    await page.route(/\/api\/social\/me\/wallet\?identity/, async (route) => { await held; await route.fallback(); });
    await page.goto(`/coin/${encodeURIComponent(COINS.MOON!.coinType)}`, { waitUntil: "commit" });
    const orders = page.locator('[data-coin-slot="orders"] > [aria-label="Your orders"]');
    const top = () => page.locator('[aria-labelledby="coin-checks"]').filter({ visible: true }).first().evaluate((card) => card.getBoundingClientRect().top + scrollY - document.querySelector('[data-coin-slot="orders"]:not([data-phone-preview])')!.parentElement!.getBoundingClientRect().top - scrollY);
    await page.locator('[data-coin-slot="orders"][data-expected] > :only-child').first().waitFor({ state: "attached" });
    // The checks card grows and shrinks below its own top, so only that top is asked about.
    await page.locator('[aria-labelledby="coin-checks"]').filter({ visible: true }).first().waitFor();
    assert.equal(await orders.count(), 0, "the line is still on its way");
    // What stands between the two on a phone arrives by itself first.
    let before = NaN;
    for (let now = await top(); now !== before; now = await top()) {
      before = now;
      await page.waitForTimeout(700);
    }
    release();
    await orders.getByRole("button", { name: "Sign to show limit orders" }).waitFor();
    assert.ok(Math.abs(await top() - before) < 1);
  });
}

test("On a phone the coin's name and its holders each answer their own press", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: `/coin/${encodeURIComponent(COINS.MOON!.coinType)}` });
  const holders = page.getByRole("button", { name: /^Show [\d,.K]+ holders$/ }).first();
  const name = page.locator("[data-coin-identity] [data-copy-value]");
  await holders.waitFor();
  /** Whether a press this far from the control's middle, in its own heights, lands on it. */
  const answers = (control: typeof name, down: number) => control.evaluate((node, part) => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(left + width / 2, top + height * (.5 + part)));
  }, down);
  for (const down of [-.45, 0, .45]) assert.ok(await answers(name, down), `the name at ${down}`);
  for (const down of [-.9, 0, .8]) assert.ok(await answers(holders, down), `the holders at ${down}`);
});
