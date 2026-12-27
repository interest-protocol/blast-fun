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

const table = (page: Page) => page.locator('section[aria-label="Your portfolio"]');
const items = (page: Page) => table(page).locator("[data-board-item]");
const show = (page: Page, name: "All" | "Coins" | "Limits" | "DCAs") => page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: new RegExp(`^${name}`) }).click();
const cents = (text: string) => Number(text.replace(/[^\d.]/g, "")) * (/K/.test(text) ? 1e3 : /M/.test(text) ? 1e6 : 1);

/** Every row's money, and the total over them. */
async function money(page: Page) {
  const values = await table(page).locator("[data-board-row]").evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll("span")].filter((cell) => !cell.childElementCount).map((cell) => cell.textContent!.trim()).find((text) => /^<?\$/.test(text)) ?? row.textContent!));
  const total = await page.locator('section[aria-label="Your wallet"] p').first().locator("span").first().innerText();
  return { rows: values.map(cents), total: cents(total), said: total };
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: everything is in one table that adds up to the total, one press or one arrow away`, async (t) => {
    const { page, service } = await openBoard(t, frame, full);
    const sign = page.getByRole("button", { name: "Show limits" }).filter({ visible: true });
    await sign.click({ timeout: 30_000 });
    await sign.waitFor({ state: "hidden", timeout: 20_000 });
    await eventually(async () => await items(page).filter({ hasText: "Limit" }).count() === 7 && await items(page).filter({ hasText: "DCA" }).count() === 4 && await items(page).filter({ hasText: "Spot" }).count() === 5, "four DCAs, seven limits, five coins");
    await eventually(async () => {
      const { rows, total } = await money(page);
      return rows.length > 14 && Math.abs(rows.reduce((sum, usd) => sum + usd, 0) - total) < rows.length; // Each figure is rounded down to its dollar.
    }, "the rows add up to the total");
    const { rows, said } = await money(page);
    assert.deepEqual(rows, [...rows].sort((a, b) => b - a), "the most money first");
    t.diagnostic(`${rows.length} rows, ${rows.reduce((sum, usd) => sum + usd, 0).toFixed(2)}, ${said}`);
    const needs = page.getByRole("list", { name: "Needs you" });
    await needs.getByRole("button", { name: /SUN limit ends in/ }).waitFor();
    await needs.getByRole("button", { name: /ZEST DCA waits/ }).waitFor();
    await page.waitForTimeout(1_500);
    await page.screenshot(picture(`${frame}-all`) || {});
    if (frame === "phone") await page.screenshot({ ...(picture("phone-all-full") || {}), fullPage: true });

    if (frame === "desktop") {
      const card = page.locator('section[aria-label="Selected"]');
      await needs.getByRole("button", { name: /SUN limit/ }).click();
      await card.getByText("Buy 250 SUI").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("board-limit") || {});
      await show(page, "DCAs");
      await items(page).first().click();
      await card.getByText("1 of 4").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("board-dca") || {});
      await page.keyboard.press("ArrowDown");
      await card.getByText("2 of 4").waitFor();
      assert.equal(await items(page).nth(1).getAttribute("aria-pressed"), "true");
      assert.ok(await items(page).nth(1).evaluate((row) => row === document.activeElement), "the focus goes along");
      await show(page, "Coins");
      await items(page).filter({ hasText: "AUG" }).click();
      await card.getByRole("button", { name: "Sell", exact: true }).waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("board-coin") || {});
      for (const tab of ["Holders", "Bubble map", "Your trades"]) {
        await page.getByRole("radio", { name: tab, exact: true }).click();
        await page.waitForTimeout(tab === "Bubble map" ? 4_000 : 1_200);
        await page.screenshot(picture(`board-coin-${tab.toLowerCase().replace(" ", "-")}`) || {});
      }
      await page.getByRole("radio", { name: "Chart", exact: true }).click();
      await show(page, "DCAs");
      await items(page).first().click();
      // The range a trader picks goes along to the next coin.
      const range = page.getByRole("group", { name: "Price returns" }).first().getByRole("button", { name: /^Show 1h/ });
      await range.click();
      await eventually(async () => await range.getAttribute("aria-pressed") === "true", "one hour on the first coin");
      await items(page).nth(2).click();
      await card.getByText("3 of 4").waitFor();
      await eventually(async () => await range.getAttribute("aria-pressed") === "true", "one hour on the next coin too");
      await items(page).first().click();
    } else {
      await items(page).filter({ hasText: "AUG" }).filter({ hasText: "Spot" }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "Sell", exact: true }).waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("phone-coin") || {});
      await sheet.getByRole("button", { name: "Close" }).click();
      await sheet.waitFor({ state: "hidden" });
      await show(page, "Limits");
      await items(page).first().click();
      await sheet.getByText("1 of 7").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("phone-limit") || {});
      await sheet.getByRole("button", { name: "Next", exact: true }).click();
      await sheet.getByText("2 of 7").waitFor();
      await sheet.getByRole("button", { name: "Close" }).click();
      await sheet.waitFor({ state: "hidden" });
      await show(page, "DCAs");
      await items(page).first().click();
      await sheet.getByText("1 of 4").waitFor();
      await page.waitForTimeout(1_500);
      await page.screenshot(picture("phone-dca") || {});
    }

    await page.getByRole("button", { name: "Stop DCA", exact: true }).click();
    assert.deepEqual(service.cancelled, [], "the first press only asks");
    await page.getByRole("button", { name: "Confirm cancel", exact: true }).click();
    await eventually(async () => service.cancelled.length === 1, "the order's end");
  });

  if (frame === "desktop") test("desktop: every form opens beside the chart, and the page stays in reach", async (t) => {
    const { page } = await openBoard(t, frame, full);
    const card = page.locator("section[aria-label='Selected']");
    const form = page.locator("[data-side-page]");
    const chart = page.locator("[data-coin-page=trade]").locator("..");
    /** Beside the chart and the table, from the top of the one to the foot of the other, or in a short window to the bar at its bottom. */
    const beside = async () => {
      // The trading code arrives after the form, which is drawn again for it.
      const [side, by, under] = [await form.filter({ visible: true }).boundingBox(), await chart.boundingBox(), await page.getByRole("region", { name: "Your portfolio" }).boundingBox()];
      const bar = await page.getByRole("contentinfo", { name: "Trading dock" }).filter({ visible: true }).boundingBox();
      if (!side || !by || !under || !bar) return false;
      const [end, foot] = [side.y + side.height, under.y + under.height];
      return side.x > by.x + by.width && side.y === by.y && end < bar.y && (Math.abs(end - foot) < 1 || bar.y - end < 24);
    };
    await items(page).filter({ hasText: "AUG" }).filter({ hasText: "Spot" }).click({ timeout: 30_000 });
    await card.getByRole("button", { name: "Buy", exact: true }).waitFor();
    for (const [press, title] of [["Buy", "Buy AUG"], ["Sell", "Sell AUG"], ["Limit", "AUG limit order"], ["DCA", "AUG DCA"], ["Bridge", "Bridge"]] as const) {
      await card.getByRole("button", { name: press, exact: true }).click();
      await form.and(page.getByRole("region", { name: title, exact: true })).waitFor({ timeout: 20_000 });
      await eventually(beside, `${title} stands beside the chart`);
      assert.equal(await page.getByRole("dialog").filter({ visible: true }).count(), 0, "no window over the page");
      await eventually(() => form.filter({ visible: true }).evaluate((at) => at.contains(document.activeElement)), "the keyboard is in the form");
      await page.waitForTimeout(1_200);
      await page.screenshot(picture(`side-${press.toLowerCase()}`) || {});
      await page.keyboard.press("Escape");
      await card.waitFor();
    }
    for (const name of ["Deposit", "Withdraw"]) {
      await page.locator("section[aria-label='Your wallet']").getByRole("button", { name, exact: true }).click();
      await form.and(page.getByRole("region", { name, exact: true })).waitFor({ timeout: 20_000 });
    }
    await card.waitFor({ state: "hidden" });
    for (const height of [720, 900]) {
      await page.setViewportSize({ width: 1440, height });
      await eventually(beside, `the card ends above the bar in a window of ${height}`);
    }
    // The coin's name takes an open form along; a row brings back its own card.
    await form.getByRole("button", { name: "Back", exact: true }).click();
    await card.getByRole("button", { name: "Buy", exact: true }).click();
    await form.and(page.getByRole("region", { name: "Buy AUG", exact: true })).waitFor();
    await page.getByRole("button", { name: /Change coin/ }).filter({ visible: true, hasText: "August" }).click();
    await page.getByRole("searchbox", { name: "Search coins" }).fill("night");
    await eventually(async () => /NIGHT/.test(await page.getByRole("listbox", { name: "Coins" }).getByRole("option").first().innerText()), "the coin by that name");
    await page.keyboard.press("Enter");
    await form.and(page.getByRole("region", { name: "Buy NIGHT", exact: true })).waitFor({ timeout: 20_000 });
    await items(page).filter({ hasText: "AUG" }).filter({ hasText: "Spot" }).click();
    await card.getByRole("heading", { name: /AUG/ }).waitFor();
    assert.equal(await form.count(), 0);
    await page.keyboard.press("s");
    await form.waitFor({ timeout: 10_000 });
    assert.equal(await page.getByRole("dialog").filter({ visible: true }).count(), 0, "the Swap key opens it there too");
  });

  test(`${frame}: the coin's name over the chart lists every coin, and Enter takes the best match`, async (t) => {
    const { page } = await openBoard(t, frame, full);
    if (frame === "phone") await items(page).filter({ hasText: "AUG" }).first().click({ timeout: 30_000 });
    await page.getByRole("button", { name: /Change coin/ }).filter({ visible: true }).click({ timeout: 30_000 });
    const list = page.getByRole("listbox", { name: "Coins" });
    const coins = list.getByRole("option");
    await list.getByRole("group", { name: "All coins" }).getByRole("option").first().waitFor({ timeout: 20_000 });
    assert.match(await coins.first().innerText(), /\$/, "the wallet's own coins come first, with what it holds");
    await page.waitForTimeout(1_200);
    await page.screenshot(picture(`${frame}-coins`) || {});
    await expectNoOverflow(page);
    const search = page.getByRole("searchbox", { name: "Search coins" });
    if (frame === "desktop") assert.ok(await search.evaluate((input) => input === document.activeElement), "typing works at once");
    await search.press("ArrowDown");
    assert.equal(await coins.nth(1).getAttribute("aria-selected"), "true");
    await search.fill("night");
    await eventually(async () => /NIGHT/.test(await coins.first().innerText()), "the coin by that name");
    // Only the server knows this name for it, so the row stands on an answer.
    await page.route((url) => url.pathname === "/api/social/trades/coins" && url.searchParams.get("q") === "darkness", async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace("darkness", "night") }) }));
    await search.fill("darkness");
    await eventually(async () => /NIGHT/.test(await coins.first().innerText({ timeout: 1_000 }).catch(() => "")), "the coin the server found");
    await search.fill("nosuchcoin");
    await search.press("Enter");
    await page.waitForTimeout(300);
    assert.ok(await search.isVisible(), "Enter never takes a coin of the search before");
    await search.fill("night");
    await eventually(async () => /NIGHT/.test(await coins.first().innerText({ timeout: 1_000 }).catch(() => "")), "the coin by that name again");
    // The Enter that ends a word composed on a Chinese or Japanese keyboard, as Chrome and as Safari send it.
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) await search.dispatchEvent("keydown", { key: "Enter", ...composing });
    await page.waitForTimeout(300);
    assert.ok(await search.isVisible(), "it chooses a word, not a coin");
    await search.press("Enter");
    await list.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: /Change coin/ }).filter({ visible: true, hasText: "NIGHT" }).waitFor();
    assert.match(page.url(), /night/i);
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
    const rows = [...document.querySelectorAll<HTMLElement>("[data-board-row], [role=option]")].filter((row) => row.scrollWidth > row.clientWidth + 1).map((row) => row.textContent ?? "");
    return [...wide, ...rows];
  }), []);
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: a new wallet and a crowded one both have a page that holds`, async (t) => {
    const { page } = await openBoard(t, frame, undefined);
    await stub.portfolioEmpty(true);
    await page.goto(`${BASE_URL}/trade`);
    await page.getByText("Nothing in your wallet yet").filter({ visible: true }).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_200);
    await page.screenshot(picture(`${frame}-empty`) || {});
    await expectNoOverflow(page);
    await stub.portfolioEmpty(false);

    await crowded(page);
    if (frame === "phone") await page.setViewportSize({ width: 320, height: 693 });
    await page.goto(`${BASE_URL}/trade`);
    await page.getByRole("button", { name: "Search your portfolio" }).click({ timeout: 30_000 });
    const search = page.getByRole("searchbox", { name: "Search your portfolio" });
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

test("the page scrolls with the pointer over the table", async (t) => {
  const { page } = await openBoard(t, "desktop", full);
  await page.setViewportSize({ width: 1440, height: 680 });
  await page.getByRole("button", { name: "Show limits" }).filter({ visible: true }).waitFor({ timeout: 30_000 });
  await show(page, "DCAs");
  const top = () => page.evaluate(() => scrollY);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const end = await top();
  assert.ok(end > 100, "the page is taller than the window");
  await items(page).first().hover();
  await page.mouse.wheel(0, -2000);
  await eventually(async () => (await top()) < end, "the page to follow the wheel");
});
