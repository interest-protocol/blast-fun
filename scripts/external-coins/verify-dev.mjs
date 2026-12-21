import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { webkit } from "playwright-core";
import { CORE_COINS } from "../../packages/core/src/modules/social/portfolio/core-coins.ts";

const coins = JSON.parse(readFileSync(0, "utf8"));
const origin = "https://dev.blast.fun";
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const held = new Set();
  const prices = new Set();
  const sui = "0x" + "2".padStart(64, "0") + "::sui::SUI";
  page.on("websocket", socket => {
    socket.on("framereceived", ({ payload }) => {
      try {
        for (const match of String(payload).matchAll(/^event: *set\r?\ndata: *(.+)$/gm)) {
          const { ok, held: subscriptions } = JSON.parse(match[1]);
          const coin = coins.find(c => c.coinType === subscriptions?.swap_coin);
          // The active chart subscribes to SUI and the pools. The recent bar adds token prices separately.
          if (ok) for (const type of subscriptions.price_coins) prices.add(type);
          if (ok && coin && subscriptions.price_coins.includes(sui) &&
              [coin.poolKey, coin.additionalTapePool].filter(Boolean).every(key => subscriptions.pools.includes(key))) {
            held.add(coin.coinType);
          }
        }
      } catch {
        // Other feeds also send binary frames.
      }
    });
  });
  const password = readFileSync(homedir() + "/.config/blast-dev-site/password", "utf8").trim();
  const login = await page.request.post(origin + "/_blast-dev-access", {
    form: { password }, headers: { Origin: origin }, maxRedirects: 0,
  });
  assert.equal(login.status(), 303);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    for (const coin of coins) {
      const { coinType, symbol } = coin;
      held.clear();
      const response = await page.goto(origin + "/coin/" + encodeURIComponent(coinType), { waitUntil: "domcontentloaded" });
      assert.equal(response.status(), 200);
      const heading = page.locator("h1").filter({ hasText: "$" + symbol }).first();
      await heading.waitFor({ state: "visible" });
      if (coin.verifiedCommunity) await heading.getByLabel("Verified community").first().waitFor();
      if (coin.postQuantum) await heading.locator('a[href$="' + coin.postQuantum + '"]').first().waitFor();
      const recent = page.getByRole("navigation", { name: "Recent coins" });
      // On phones the current coin is available alongside previous visits in edit mode.
      if (width === 390) await recent.getByRole("button", { name: "Recent coins, edit" }).click();
      const chip = recent.locator('a[aria-label^="' + symbol + ' ·"][aria-label*="' + coin.period + '"][aria-label*="%"]');
      await chip.first().waitFor({ state: "attached" });
      await chip.first().evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      const label = await chip.first().getAttribute("aria-label");
      if (width === 1440) {
        await recent.getByRole("button", { name: "Pin " + symbol + " first", exact: true }).click();
        await recent.locator('a[aria-label^="' + symbol + ' · Pinned first"][aria-label*="%"]').waitFor();
      } else {
        await recent.getByRole("button", { name: "Done editing recent coins" }).click();
        const buy = page.getByRole("button", { name: "Buy", exact: true }).last();
        await buy.click();
      }
      for (const mode of ["Limit", "DCA"]) {
        const tab = page.getByRole("tab", { name: mode, exact: true }).first();
        await tab.click();
        assert.equal(await tab.getAttribute("aria-selected"), "true");
      }
      const deadline = Date.now() + 10000;
      while (!held.has(coinType) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      assert(held.has(coinType), "Hints pool subscription missing for " + symbol);
      console.log(width, label, "Limit, DCA and Hints passed");
    }
    if (width === 1440) {
      // Check the pinned price away from its chart and seed a previous visit for mobile.
      const other = CORE_COINS.find(c => c.symbol === "FAITH");
      await page.goto(origin + "/coin/" + encodeURIComponent(other.coinType), { waitUntil: "domcontentloaded" });
      const pinned = coins.at(-1);
      const recent = page.getByRole("navigation", { name: "Recent coins" });
      await recent.locator('a[aria-label^="' + pinned.symbol + ' · Pinned first"][aria-label*="' +
        pinned.period + '"][aria-label*="%"]').first().waitFor({ state: "visible" });
      const deadline = Date.now() + 15000;
      while (!prices.has(pinned.coinType) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  for (const { coinType, symbol } of coins) {
    assert(prices.has(coinType), "Hints price missing for " + symbol);
  }
} finally {
  await browser.close();
}
