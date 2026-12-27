/**
 * The Portfolio page with a wallet that has orders and coins: everything is listed, the arrows walk it, and an order ends
 * after a second press. The orders stand at the spec's own order service; nothing reaches a chain.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import type { SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import type { DcaOrder, LimitOrder } from "../../src/components/launchpad/trade/orders/aftermath-orders.ts";
import { BASE_URL, COINS, FRAMES, eventually, openHome, stub, VIEWER, type Frame, type HomeOptions } from "../lib/home.ts";
import { PROFILE_PNL } from "../../test/fixtures/social/profile/pnl-fixtures.ts";
import { openOrderService, serveDeployedMarkets, type Standing } from "../lib/orders.ts";

const SUI = "0x2::sui::SUI";
const HOUR = 3_600_000, DAY = 24 * HOUR;
const ONE = 1_000_000_000n;
const id = (n: number) => `0x${String(n).padStart(64, "d")}`;
const digest = "11111111111111111111111111111111";

/** A coin's price in SUI on the stub's board: a billion coins, and SUI at the stub's own price. */
async function prices() {
  const { coins } = await stub.state();
  return (symbol: string) => coins.find((coin) => coin.symbol === symbol)!.cap / 1e9 / 3.2;
}

const dca = (n: number, symbol: string, each: bigint, total: number, done: number, everyMs: number, price: number, extra: Partial<DcaOrder["overview"]> = {}): DcaOrder => {
  const now = Date.now(), created = { timestamp: now - (done + 1) * everyMs, txnDigest: digest };
  const got = BigInt(Math.round(Number(each) / (price * 0.9)));
  return {
    objectId: id(n), failed: [],
    trades: Array.from({ length: done }, (_, i) => ({ allocatedCoin: { coin: SUI, amount: each }, buyCoin: { coin: COINS[symbol]!.coinType, amount: got }, txnDigest: digest, txnTimestamp: created.timestamp + (i + 1) * everyMs })),
    overview: {
      created, allocatedCoin: { coin: SUI, amount: each * BigInt(total) }, buyCoin: { coin: COINS[symbol]!.coinType, amount: got * BigInt(done) }, totalSpent: each * BigInt(done),
      intervalMs: everyMs, totalTrades: total, tradesRemaining: total - done, nextTrade: { timestamp: now + everyMs / 3 }, ...extra,
    },
  };
};

/** `at`: the target against the price of now. */
const limit = (n: number, symbol: string, side: "buy" | "sell", sui: number, at: number, leftMs: number, price: number): LimitOrder => {
  const [quote, asset] = [BigInt(sui) * ONE, BigInt(Math.round(sui / (price * at))) * ONE];
  const coin = COINS[symbol]!.coinType;
  const [sold, asked] = side === "buy" ? [{ coin: SUI, amount: quote }, { coin, amount: asset }] : [{ coin, amount: asset }, { coin: SUI, amount: quote }];
  return { objectId: id(100 + n), allocatedCoin: sold, buyCoin: asked, currentAmountSold: 0n, currentAmountBought: 0n, created: { timestamp: Date.now() - DAY, txnDigest: digest }, expiryTimestamp: Date.now() + leftMs, status: "Active" };
};

/** The stub charts every pool at one price. The coins this spec opens stand at it on the board too. */
const CHARTED = 53_120_000;

async function full(): Promise<Standing> {
  for (const symbol of ["AUG", "NIGHT", "SUN", "ZEST"]) await stub.tick({ symbol, cap: CHARTED });
  const priceOf = await prices();
  const [a, b] = ["VELA", "CEDAR"];
  return {
    dca: [
      dca(1, "AUG", 10n * ONE, 20, 12, HOUR, priceOf("AUG")),
      dca(2, "NIGHT", 50n * ONE, 24, 9, 3 * HOUR, priceOf("NIGHT")),
      dca(3, "ZEST", 30n * ONE, 12, 4, 4 * HOUR, priceOf("ZEST"), { strategy: { minPrice: BigInt(Math.round(Number(30n * ONE) / (priceOf("ZEST") * 0.7))), maxPrice: 0n } }),
      dca(4, a, 25n * ONE, 10, 0, 7 * DAY, priceOf(a)),
    ],
    limit: [
      limit(1, "AUG", "buy", 200, 0.985, 4 * DAY, priceOf("AUG")), limit(2, "SUN", "buy", 250, 0.88, 3 * HOUR, priceOf("SUN")),
      limit(3, "SNOW", "sell", 150, 1.3, 6 * DAY, priceOf("SNOW")), limit(4, "AUG", "sell", 400, 2.4, 30 * DAY, priceOf("AUG")),
      limit(5, a, "buy", 300, 0.8, 13 * DAY, priceOf(a)), limit(6, b, "buy", 500, 0.72, 2 * DAY, priceOf(b)), limit(7, b, "sell", 90, 1.9, 900 * DAY, priceOf(b)),
    ],
  };
}

/** Whole coins the stub's wallet holds. */
const HELD = { AUG: 300_000, SNOW: 500_000, MOON: 2_000_000 } as const;

/** What each held coin made, sold and held: one up, one down, one even. */
const RECORD: SocialPnl & { wallet: string } = {
  ...PROFILE_PNL, wallet: VIEWER.address,
  assets: ([["AUG", "13300.00", "0.00", "2636.00"], ["SNOW", "20.00", "4.00", "6.05"], ["MOON", "12.00", "0.00", "6.80"]] as const).map(([symbol, basis_usd, realized_usd, unrealized_usd]) => ({
    ...PROFILE_PNL.assets[0]!, coin_type: COINS[symbol]!.coinType, symbol, icon_url: null, tracked_balance: `${HELD[symbol]}000000000`, basis_usd, realized_usd, unrealized_usd, total_usd: (Number(realized_usd) + Number(unrealized_usd)).toFixed(2),
  })),
};

const picture = (name: string) => process.env.E2E_ARTIFACTS && { path: `${process.env.E2E_ARTIFACTS}/${name}.png` };

async function openBoard(t: TestContext, frame: Frame, standing: (() => Promise<Standing>) | undefined, options: HomeOptions = {}, query = "") {
  const home = await openHome(t, { frame, signedIn: true, reducedMotion: true, ...options });
  const service = await openOrderService(home, await standing?.());
  await serveDeployedMarkets(home.page);
  await home.page.route((url) => url.pathname === "/api/social/me/pnl", (route) => route.fulfill({ json: RECORD }));
  await home.page.goto(`${BASE_URL}/trade${query}`, { timeout: 60_000 });
  await home.page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
  return { home, service, page: home.page };
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: every order and coin is here, one press or one arrow away`, async (t) => {
    const { home, page, service } = await openBoard(t, frame, full);
    const kinds = page.getByRole("radiogroup", { name: "Your portfolio" });
    const show = page.getByRole("button", { name: "Show limits" }).filter({ visible: true });
    if (frame === "phone") await kinds.getByRole("radio", { name: /Limits/ }).click({ timeout: 30_000 });
    await show.click({ timeout: 30_000 });
    await show.waitFor({ state: "hidden", timeout: 20_000 });

    if (frame === "desktop") {
      const list = (name: string) => page.locator(`section[aria-label="${name}"] [data-board-item]`);
      await eventually(async () => [await list("DCAs").count(), await list("Limits").count(), await list("Coins").count()].join() === "4,7,3", "four DCAs, seven limits, three coins");
      await list("Limits").first().getByText("% away").waitFor();
      await list("DCAs").filter({ hasText: "ZEST" }).getByText("Waiting").waitFor();
      const card = page.locator('section[aria-label="Selected"]');
      await list("DCAs").first().click();
      await card.getByText("DCA 1 of 4").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("board-dca") || {});
      await page.keyboard.press("ArrowDown");
      await card.getByText("DCA 2 of 4").waitFor();
      assert.equal(await list("DCAs").nth(1).getAttribute("aria-pressed"), "true");
      assert.ok(await list("DCAs").nth(1).evaluate((row) => row === document.activeElement), "the focus goes along");
      await list("Limits").nth(1).click();
      await card.getByText("Limit 2 of 7").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("board-limit") || {});
      await list("Coins").first().click();
      await card.getByText("Coin 1 of 3").waitFor();
      for (const tab of ["Holders", "Bubble map", "Your trades"]) {
        await page.getByRole("radio", { name: tab, exact: true }).click();
        await page.waitForTimeout(tab === "Bubble map" ? 4_000 : 1_200);
        await page.screenshot(picture(`board-coin-${tab.toLowerCase().replace(" ", "-")}`) || {});
      }
      await page.getByRole("radio", { name: "Chart", exact: true }).click();
      await list("DCAs").first().click();
      // The range a trader picks goes along to the next coin.
      const range = page.getByRole("group", { name: "Price returns" }).first().getByRole("button", { name: /^Show 1h/ });
      await range.click();
      await eventually(async () => await range.getAttribute("aria-pressed") === "true", "one hour on the first coin");
      await list("DCAs").nth(2).click();
      await card.getByText("DCA 3 of 4").waitFor();
      await eventually(async () => await range.getAttribute("aria-pressed") === "true", "one hour on the next coin too");
      await list("DCAs").first().click();
    } else {
      await page.getByText("1 of 7").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("phone-limit") || {});
      await kinds.getByRole("radio", { name: /DCAs/ }).click();
      await page.getByText("1 of 4").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("phone-dca") || {});
      await page.screenshot({ ...(picture("phone-dca-full") || {}), fullPage: true });
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByText("2 of 4").waitFor();
      await page.getByRole("button", { name: /2 of 4. See all/ }).click();
      const all = page.getByRole("dialog", { name: "DCAs" });
      await all.locator("[data-board-item]").nth(3).waitFor();
      await page.waitForTimeout(600);
      await page.screenshot(picture("phone-list") || {});
      await all.locator("[data-board-item]").first().click();
      await all.waitFor({ state: "hidden" });
      await kinds.getByRole("radio", { name: /Coins/ }).click();
      await page.getByText("1 of 3").waitFor();
      await page.waitForTimeout(1_000);
      await page.screenshot(picture("phone-coin") || {});
      await kinds.getByRole("radio", { name: /DCAs/ }).click();
    }

    await page.getByRole("button", { name: "Stop DCA", exact: true }).click();
    assert.deepEqual(service.cancelled, [], "the first press only asks");
    await page.getByRole("button", { name: "Confirm cancel", exact: true }).click();
    await eventually(async () => service.cancelled.length === 1, "the order's end");
  });
}

/** A wallet at its worst: many coins, a very long name, a tiny and a huge figure. */
async function crowded(page: Page) {
  await page.route((url) => url.pathname === "/api/social/me/portfolio" && url.searchParams.get("view") !== "summary", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const more = Array.from({ length: 60 }, (_, i) => ({
      ...body.coins[0], coin_type: `0x${String(i + 5_000).padStart(64, "0")}::many::MANY${i}`, symbol: i === 0 ? "SUPERCALIFRAGILISTIC" : `MANY${i}`, name: i === 0 ? "The Longest Coin Name Anybody Ever Put On Sui" : `Coin ${i}`,
      balance: i === 0 ? "987654321987654321987" : "1230000000000", value_usd: i === 0 ? "1234567.89" : (900 - i * 13.37).toFixed(2), basis_usd: "500.00", basis_usd_exact: "500", pnl_usd: "-12.34", pnl_multiple: "0.9753",
    }));
    await route.fulfill({ response, json: { ...body, coins: [...body.coins, ...more] } });
  });
}

/** Nothing on the page is wider than the window, and no list pushes past its card. */
async function expectNoOverflow(page: Page) {
  assert.deepEqual(await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth ? ["the page"] : [];
    const rows = [...document.querySelectorAll<HTMLElement>("[data-board-item]")].filter((row) => row.scrollWidth > row.clientWidth + 1).map((row) => row.textContent ?? "");
    return [...wide, ...rows];
  }), []);
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: a new wallet and a crowded one both have a page that holds`, async (t) => {
    const { page } = await openBoard(t, frame, undefined);
    await stub.portfolioEmpty(true);
    await page.goto(`${BASE_URL}/trade`);
    await page.getByText("No DCAs running").filter({ visible: true }).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_200);
    await page.screenshot(picture(`${frame}-empty`) || {});
    await expectNoOverflow(page);
    await stub.portfolioEmpty(false);

    await crowded(page);
    if (frame === "phone") await page.setViewportSize({ width: 320, height: 693 });
    await page.goto(`${BASE_URL}/trade`);
    if (frame === "phone") {
      await page.getByRole("radio", { name: /Coins/ }).click({ timeout: 30_000 });
      await page.waitForTimeout(1_200);
      await page.screenshot(picture("phone-crowded") || {});
      await page.getByRole("button", { name: /See all/ }).click();
    } else await page.getByRole("button", { name: "Search your coins" }).click({ timeout: 30_000 });
    const search = page.getByRole("searchbox", { name: "Search your coins" });
    await page.waitForTimeout(800);
    await page.screenshot(picture(`${frame}-crowded-list`) || {});
    await expectNoOverflow(page);
    await search.fill("many42");
    await eventually(async () => await page.locator('[data-board-item^="0x"], [data-board-item*="many"]').filter({ visible: true }).count() === 1, "one coin by that name");
  });

  test(`${frame}: a guest is asked to sign in, with a chart to look at`, async (t) => {
    const { page } = await openBoard(t, frame, undefined, { signedIn: false });
    await page.getByRole("button", { name: /Sign in/ }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_500);
    await page.screenshot(picture(`${frame}-guest`) || {});
    await expectNoOverflow(page);
  });
}
