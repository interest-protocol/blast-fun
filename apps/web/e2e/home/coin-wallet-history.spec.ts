import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";
import { COINS, openHome } from "../lib/home.ts";
import { PROFILE_PNL } from "../../test/fixtures/social/profile/pnl-fixtures.ts";

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " trader selection opens a single wallet with its own totals and no unrelated pagination", async t => {
    const coin = COINS.AUG!.coinType;
    const { page } = await openHome(t, { frame, path: "/coin/" + encodeURIComponent(coin), reducedMotion: true });
    page.setDefaultTimeout(45000);
    const activity = page.getByRole("region", { name: "Trading activity" });
    const panel = activity.locator('[data-activity-panel="trades"]');
    const requests: URL[] = [];
    await page.route(url => /\/social\/wallets\/0x[a-f0-9]{64}(\/trades)?$/.test(url.pathname), async route => {
      const url = new URL(route.request().url());
      const address = url.pathname.split("/wallets/")[1]!.split("/")[0]!;
      if (!url.pathname.endsWith("/trades")) {
        await route.fulfill({ json: { address, callsign: null, coins: [], pnl: PROFILE_PNL } });
        return;
      }
      requests.push(url);
      const common = { kind: "trade_buy", decimals: 6, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 };
      await route.fulfill({ json: { address, scope: "indexed_blast_trades", market_through: "100", receipts_through: "100",
        trades: [1, 2].map(n => ({ ...common, id: String(n), timestamp_ms: String(Date.now() - n * 60000), digest: "1".repeat(44),
          venue: "blast_curve", coin_type: normalizeStructTag(coin), symbol: "AUG", coin_atoms: "1000000", quote_atoms: "5000000000",
          usd_value: "3.25", settlement: "wallet" })),
        summary: [{ ...common, count: 2, coin_atoms: "2000000", quote_atoms: "10000000000", usd_value: "6.5", gross: false }], next: null,
      } });
    });
    await activity.getByRole("tab", { name: "Trades", selected: true }).waitFor();
    const more = panel.getByRole("button", { name: "Show more", exact: true });
    const funnel = panel.locator("[data-wallet-filter]:visible").first();
    await funnel.waitFor().catch(async error => {
      t.diagnostic((await activity.innerText()).slice(0, 400));
      throw error;
    });
    const rows = panel.locator("ol:visible > li");
    // Wait for the default $1 filter to price AUG's 0.25 SUI trades before taking a snapshot.
    await rows.filter({ hasText: "0.25 SUI" }).first().waitFor({ state: "hidden" });
    // An older page that takes over 3 seconds, as on a busy machine, offers Retry in the same place.
    const retry = panel.getByRole("button", { name: "Retry older trades", exact: true });
    for (let tries = 0; tries < 3; tries++) {
      await more.or(retry).first().waitFor();
      if (await more.isVisible()) break;
      await retry.click();
    }
    await more.waitFor();
    // The feed can append an older page while filling the viewport.
    const positions = () => rows.evaluateAll(items => items.map(item => item.getAttribute("data-stat")));
    const initialRows = await positions();
    assert.ok(initialRows.length > 2 && initialRows.every(Boolean));
    if (frame === "phone") await funnel.tap();
    else {
      await funnel.hover();
      await activity.getByText("Paused", { exact: true }).waitFor();
      await funnel.click();
    }
    const totals = panel.locator('[aria-label="Wallet totals for this coin"]');
    await totals.waitFor().catch(async error => {
      t.diagnostic((await activity.innerText()).slice(0, 400));
      throw error;
    });
    assert.deepEqual(await totals.locator("dt").allTextContents(), ["2 buys", "0 sells", "Holding", "Total P&L"]);
    assert.match(await totals.innerText(), /Avg MC/);
    const summaryBox = await totals.boundingBox();
    const firstTrade = await rows.first().boundingBox();
    assert.ok(summaryBox && firstTrade && summaryBox.y + summaryBox.height <= firstTrade.y,
      "The pinned wallet summary sits above the first trade");
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.searchParams.get("coin"), normalizeStructTag(coin));
    assert.equal(await rows.count(), 2);
    assert.equal(await more.count(), 0);
    assert.ok(await panel.evaluate(e => e.scrollWidth <= e.clientWidth));
    assert.ok(await totals.evaluate(e => e.scrollWidth <= e.clientWidth));
    const clear = activity.getByRole("button", { name: /^Clear wallet 0x/ });
    if (frame === "phone") await clear.tap();
    else {
      await clear.click();
      await page.mouse.move(0, 0);
    }
    await more.waitFor().catch(async error => {
      t.diagnostic((await activity.innerText()).slice(0, 600));
      t.diagnostic("Rows after clearing: " + await rows.count());
      throw error;
    });
    assert.equal(await totals.count(), 0);
    assert.deepEqual((await positions()).slice(0, initialRows.length), initialRows);
    assert.equal(requests.length, 1);
  });
}
