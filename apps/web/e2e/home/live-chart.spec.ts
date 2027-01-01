import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";

import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { COINS, openHome, stub, type Frame } from "../lib/home.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";

/*
 * Live on a coin's page: every trade moves the newest candle, stands beside it as a buy or a sell and moves the buy
 * pressure, and nothing moves without a trade (Jose, 2026-12-29).
 */
const path = `/coin/${encodeURIComponent(COINS.AUG!.coinType)}?range=live&interval=1s`;
const wallet = (index: number) => `0x${(index + 1).toString(16).padStart(64, "0")}`;

async function openLive(t: TestContext, frame: Frame, { reducedMotion = false, animations = "Full", counted = true } = {}) {
  const home = await openHome(t, { frame, path: "/", reducedMotion });
  const { page } = home;
  await page.evaluate((mode) => localStorage.setItem("blast.animations", JSON.stringify(mode)), animations);
  // The stub's live line names another deployment than its coin page expects, and the page drops what a stranger sends.
  let sockets = 0;
  const fenced = new Set<string>(), traded = new Set<string>();
  await page.routeWebSocket(/\/v1\/socket/, (socket) => {
    sockets++;
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (typeof message === "string") {
        const pool = /"pool_key":"([^"]+)"/.exec(message)?.[1];
        if (pool && message.includes('"state":"live"')) fenced.add(pool);
        if (pool && message.includes('"trade"')) traded.add(pool);
      }
      socket.send(typeof message === "string" ? message.replaceAll("a".repeat(64), FIXTURE_DEPLOYMENT) : message);
    });
  });
  // Home follows no pool, so the one fenced from here on is this coin's.
  fenced.clear();
  await page.goto(path, { waitUntil: "load" });
  await page.locator("[data-kline-plot][data-timing-state=settled] canvas").first().waitFor({ timeout: 30_000 });
  // Its line opens a moment after the chart. From then on the very first trade shows.
  for (let tries = 0; tries < 40 && !fenced.size; tries++) await page.waitForTimeout(250);
  assert.ok(fenced.size, "the page follows the coin's pool");
  await page.waitForTimeout(500);
  await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "25", trader: wallet(1), counted });
  await page.locator("[data-side][data-tier]").first().waitFor({ timeout: 5_000 });
  assert.ok((await floats(page)).length, "a trade stands beside the candle");
  assert.ok(traded.size && [...traded].every((pool) => fenced.has(pool)), "of the pool it follows");
  return { ...home, sockets: () => sockets };
}

/** What stands beside the newest candle, and can be seen. */
const floats = (page: Page) => page.locator("[data-side][data-tier]").evaluateAll((all) =>
  all.filter((row) => row.checkVisibility({ visibilityProperty: true })).map((row) => ({ side: row.getAttribute("data-side"), text: row.textContent?.trim() ?? "", moving: getComputedStyle(row).animationName !== "none" })));

const pressure = (page: Page) => page.locator("[data-flow-bar] rect").first().getAttribute("width").then(Number);

/** The plot's pixels, which hold its candles and no label. */
const drawn = (page: Page) => page.locator("[data-kline-plot]").first().evaluate((plot) =>
  [...plot.querySelectorAll("canvas")].map((canvas) => canvas.toDataURL()).join("|"));

/** The page's big figure as written, and whether its digits are drawn to turn. */
const figure = (page: Page) => page.locator("[data-rolling-figure]").first().evaluate((box) =>
  ({ text: box.firstChild?.textContent ?? "", rolls: box.querySelector("number-flow-react") !== null }));
// After a refresh the cap can be static. Read the headline independently of its animation.
const reads = (page: Page, text: string) => page.locator("[data-no-price]").getByText(text, { exact: true })
  .first().waitFor({ state: "visible", timeout: 5_000 });

/** Labels that are shown and reach past the plot. */
const outside = (page: Page) => page.evaluate(() => {
  const plot = document.querySelector("[data-kline-plot]")!.getBoundingClientRect();
  // The room Live keeps right of its newest candle (`LIVE_LANE`), before the price axis.
  const lane = innerWidth < 768 ? 80 : 104;
  return [...document.querySelectorAll("[data-side][data-tier]")].filter((row) => row.checkVisibility({ visibilityProperty: true })).filter((row) => {
    const box = row.getBoundingClientRect();
    return box.left < plot.left || box.right > Math.min(plot.right, row.parentElement!.getBoundingClientRect().left + lane) || box.top < plot.top || box.bottom > plot.bottom;
  }).map((row) => row.textContent);
});

const turnTo = (page: Page, state: "hidden" | "visible") => page.evaluate((value) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

/** The $50K fixture at `move` times its price. The header drops trailing zeroes. */
const capAt = (move: number) => `$${Number((50 * move).toFixed(2))}K`;

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: each trade moves Live's candle, its label and the buy pressure`, async (t) => {
    const { page, sockets } = await openLive(t, frame);
    const before = await pressure(page);
    const candle = await drawn(page);
    const lines = sockets();
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "900", trader: wallet(2), move: 0.97 });
    await page.waitForFunction(() => document.querySelector("[data-side=sell][data-tier]"));
    assert.ok((await floats(page)).some(({ side, text }) => side === "sell" && text.includes("$900")));
    await page.waitForTimeout(400);
    assert.notEqual(await drawn(page), candle, "the candle went to the trade's price");
    const sold = await pressure(page);
    assert.ok(sold < before, `a sell lowers the buying side: ${before} to ${sold}`);
    await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "2000", trader: wallet(3), move: 1.04 });
    await page.waitForFunction((width) => Number(document.querySelector("[data-flow-bar] rect")?.getAttribute("width")) > width, sold);
    await reads(page, capAt(1.04));
    const move = (value: string) => page.locator(`[data-kline-chart][data-price-move="${value}"]`).first().waitFor({ timeout: 5_000 });
    await move("up");
    await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "42", trader: wallet(4), move: 1.02 });
    await move("down");
    assert.ok((await floats(page)).some(({ side, text }) => side === "buy" && text.startsWith("B ")), "a buy can lower the price");
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "18", trader: wallet(5), move: 1.02 });
    await move("flat");
    assert.equal(sockets(), lines, "all of it on the line the page has");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "nothing reaches past the window");
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: a trade the server has not counted yet adds nothing to the buys and sells, and moves nothing`, async (t) => {
    const { page } = await openLive(t, frame, { counted: false });
    const block = page.locator("[data-coin-flow]:visible").first();
    const overview = page.locator('[aria-label="Launch progress"], [aria-label="Market overview"]').filter({ visible: true }).first();
    const places = async () => [await block.boundingBox(), await overview.boundingBox()];
    const text = await block.innerText();
    const held = await places();
    assert.ok(held.every(Boolean), "the block, and the overview after it");
    // On a phone the row of changes under the plot has the windows, and the block names the one that Live reads: the last five minutes.
    const windows = frame === "phone" ? page.locator("[data-return-window]:visible") : block.getByRole("group", { name: "Window" }).getByRole("button");
    const counted = frame === "phone" ? /^Last 5 minutes at the \S+ SUI price Buys \d+ \$\S+ Net \S+ Sells \d+ \$\S+$/ : / Bought \$\S+ Net \S+ as of \S+ Sold \$\S+$/;
    assert.match(text.replaceAll(/\s+/g, " "), /^Last 24 hours as of \S+ Bought \$\S+ Net \S+ Sold \$\S+$/, "Home's day, and nothing made up from the trade");
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "900", trader: wallet(2), counted: false });
    await page.waitForFunction(() => document.querySelector("[data-side=sell][data-tier]"));
    await page.waitForTimeout(400);
    assert.equal(await block.innerText(), text);
    assert.deepEqual(await places(), held);
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "100", trader: wallet(3) });
    await (frame === "phone" ? block.filter({ hasText: "Last 5 minutes" }) : windows.first()).waitFor();
    assert.match((await block.innerText()).replaceAll(/\s+/g, " "), counted, frame === "phone" ? "the server's own count" : "the day keeps its names when the server's count comes");
    assert.deepEqual(await places(), held, "the server's count fills the places that were held");
    // Reviewed at bb56e7329: after a trade the message does not count yet, the 5m move stood at the price from before it.
    const five = (direction: string) => windows.filter({ hasText: /^5m/ }).locator(`[data-direction=${direction}]`).waitFor();
    await five("up");
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "300", trader: wallet(4), move: 0.9, counted: false });
    await five("down");
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "300", trader: wallet(5), move: 0.9 });
    await five("up");
    assert.deepEqual(await places(), held, "the move keeps its place");
  });
}

for (const frame of ["phone", "desktop"] as const) {
  // A launch always has the block: Home's day at first, on a first visit too.
  test(`${frame}: a launch opens with the place of its buys and sells, and they fill it without a move`, async (t) => {
    const { page } = await openHome(t, { frame, path: "/", reducedMotion: true });
    await page.goto(path, { waitUntil: "commit" });
    const block = page.locator("[data-coin-flow]:visible").first();
    const below = page.locator(frame === "phone" ? '[aria-label="Market overview"]' : '[aria-label="Trade direction"]').first();
    await Promise.all([block, below].map((one) => one.waitFor({ timeout: 30_000 })));
    const place = await below.boundingBox();
    await page.waitForFunction(() => /Bought\$/.test(document.querySelector("[data-coin-flow]")?.textContent ?? ""), null, { timeout: 30_000 });
    assert.deepEqual(await below.boundingBox(), place);
  });

  test(`${frame}: on a listed coin they never come over a ticket on screen: the first answer decides for the next page`, async (t) => {
    const { page } = await openHome(t, { frame, path: "/", reducedMotion: true });
    const listed = listedType("MEOW");
    let counted = true;
    let dollars = false;
    await page.route("**/social/home/coins?*", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("presale") !== listed) return route.fallback();
      url.searchParams.set("presale", COINS.AUG!.coinType);
      const data = await (await route.fetch({ url: url.href })).json();
      const [coin] = data.coins;
      const amount = (usd: string) => [{ quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1", usd, usd_complete: true }];
      const activity = { ...coin.activity, bought: dollars ? amount("30.00") : [], sold: dollars ? amount("10.00") : [] };
      const dex_swaps = { scope: "cetus_bluefin", count: 28, to_ms: Date.now(), market_checkpoint: 100, sides: { buys: 21, sells: 7 } };
      await route.fulfill({ json: { ...data, coins: [{ ...coin, activity, ...(counted && { dex_swaps }), coin_type: listed }] } });
    });
    const block = page.locator("[data-coin-flow]:visible");
    const below = page.locator(frame === "phone" ? '[data-return-window="24h"]' : '[aria-label="Trade direction"]').first();
    const remembered = (value: string) => page.waitForFunction((want) => localStorage.getItem("blast.coinFlow") === want, value, { timeout: 20_000 });
    await page.goto(`/coin/${encodeURIComponent(listed)}`, { waitUntil: "commit" });
    await below.waitFor({ timeout: 30_000 });
    await remembered("true");
    assert.equal(await block.count(), 0, "the numbers are here, and wait for the next page");
    await page.reload({ waitUntil: "commit" });
    await block.first().waitFor({ timeout: 30_000 });
    counted = false;
    await page.reload({ waitUntil: "commit" });
    await block.first().waitFor({ timeout: 30_000 });
    await remembered("false");
    assert.ok(await block.count(), "a page without numbers keeps the place it opened with");
    await page.reload({ waitUntil: "commit" });
    await below.waitFor({ timeout: 30_000 });
    assert.equal(await block.count(), 0, "and the page after it opens without");
    // Dollars that come on such a page do not wait: they stand under the chart, and the ticket stays where it was.
    dollars = true;
    await page.reload({ waitUntil: "commit" });
    await block.first().waitFor({ timeout: 30_000 });
    assert.match(await block.first().innerText(), /Net \+\$20/);
    assert.ok((await block.first().boundingBox())!.y > (await below.boundingBox())!.y, "under the chart's own periods, not over the ticket");
  });
}

/**
 * Follow the page's big figure from inside the page, by its own clock: `early` holds each figure that was drawn to turn
 * within a second of a quick change, `quick` how many changes came that soon after the one before. Asking from here
 * after each trade would take longer than that second on a busy machine, and a figure that has rested may turn.
 */
const watchFigure = (page: Page) => page.evaluate(() => {
  const REST = 900;
  const watch = { quick: 0, early: [] as string[], stop: () => {} };
  let text = "", at = -Infinity, soon = false;
  const look = () => {
    const box = document.querySelector("[data-rolling-figure]");
    if (!box) return;
    const now = performance.now(), next = box.firstChild?.textContent ?? "";
    if (next !== text) {
      soon = now - at < REST;
      if (soon) watch.quick++;
      text = next;
      at = now;
    }
    if (soon && now - at < REST && box.querySelector("number-flow-react")) watch.early.push(next);
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  watch.stop = () => observer.disconnect();
  (window as { figureWatch?: typeof watch }).figureWatch = watch;
});
const quickChanges = (page: Page) => page.evaluate(() => (window as unknown as { figureWatch: { quick: number } }).figureWatch.quick);
const figureWatch = (page: Page) => page.evaluate(() => {
  const { quick, early, stop } = (window as unknown as { figureWatch: { quick: number; early: string[]; stop: () => void } }).figureWatch;
  stop();
  return { quick, early };
});

test("phone: trades that come fast stay inside the plot, and the market cap turns its digits only after a rest", async (t) => {
  const { page } = await openLive(t, "phone");
  await watchFigure(page);
  // A busy machine draws several trades at once: go on until the figure has changed fast a few times.
  let move = 1;
  for (let index = 0; index < 20 || (index < 80 && await quickChanges(page) < 3); index++) {
    move = 1 + index / 100;
    // Amounts as wide as they get, both ways.
    await stub.emitPoolTrade({ symbol: "AUG", side: index % 2 ? "buy" : "sell", volume_usd: "12345", trader: wallet(index % 5), move });
    await page.waitForTimeout(150);
    if (index % 5 === 4) assert.deepEqual(await outside(page), []);
  }
  await reads(page, capAt(move));
  const { quick, early } = await figureWatch(page);
  assert.ok(quick > 0, "the figure changed fast");
  assert.deepEqual(early, [], "plain text while it keeps changing");
  await page.waitForTimeout(1_500);
  // A refresh of the coin leaves the figure plain, with no trade behind it, until the next one.
  await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "12345", trader: wallet(1), move: move + .01 });
  await reads(page, capAt(move + .01));
  await page.locator("[data-rolling-figure] number-flow-react").first().waitFor({ state: "attached", timeout: 5_000 });
  assert.deepEqual(await figure(page), { text: capAt(move + .01), rolls: true });
});

test("phone: a tab that comes back shows the price now, with no trade to wait for", async (t) => {
  const { page } = await openLive(t, "phone");
  await turnTo(page, "hidden");
  for (let index = 0; index < 8; index++) {
    await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "40", trader: wallet(index), move: 1.1 + index / 100 });
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(6_500);
  await turnTo(page, "visible");
  await reads(page, capAt(1.17));
  assert.deepEqual(await floats(page), [], "trades that passed unseen do not pop up afterwards");
  await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "800", trader: wallet(9), move: 1.12 });
  await page.waitForFunction(() => document.querySelector("[data-side=sell][data-tier]"));
});

for (const [name, less] of [["the phone's setting", { reducedMotion: true }], ["Blast's own setting", { animations: "Off" }]] as const) {
  test(`phone: with less motion by ${name} a trade shows at once and nothing travels`, async (t) => {
    const { page } = await openLive(t, "phone", less);
    await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "700", trader: wallet(4), move: 0.98 });
    await page.waitForFunction(() => document.querySelector("[data-side=sell][data-tier]"));
    const shown = await floats(page);
    assert.ok(shown.some(({ side }) => side === "sell"), "it can be seen");
    assert.ok(shown.every(({ moving }) => !moving));
    await page.locator('[data-kline-chart][data-price-move="down"]').first().waitFor({ timeout: 5_000 });
    assert.equal(await page.locator("number-flow-react").count(), 0);
  });
}

test("desktop: going to another coin leaves the first coin's trades behind, and the new one moves", async (t) => {
  const { page } = await openLive(t, "desktop");
  const moon = `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`;
  const plotted = page.locator("[data-kline-plot][data-timing-state=settled] canvas").first();
  await page.goto(`${moon}?range=live&interval=1s`, { waitUntil: "load" });
  await plotted.waitFor({ timeout: 30_000 });
  await page.goto(path, { waitUntil: "load" });
  await plotted.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2_000);
  await stub.emitPoolTrade({ symbol: "AUG", side: "sell", volume_usd: "640", trader: wallet(5) });
  await page.waitForFunction(() => document.querySelector("[data-side=sell][data-tier]"));
  // The coins seen last stand above the chart: this changes coin without a new page.
  await page.evaluate(() => { (window as { samePage?: boolean }).samePage = true; });
  await page.locator(`a[href^="${moon}"]`).first().click();
  await page.waitForURL((url) => url.pathname === moon);
  await plotted.waitFor({ timeout: 30_000 });
  assert.equal(await page.evaluate(() => (window as { samePage?: boolean }).samePage), true);
  assert.ok((await floats(page)).every(({ text }) => !text.includes("$640")), "no trade of the coin before");
  await page.waitForTimeout(2_000);
  await stub.emitPoolTrade({ symbol: "MOON", side: "buy", volume_usd: "77", trader: wallet(6) });
  await page.waitForFunction(() => document.querySelector("[data-side=buy][data-tier]")?.textContent?.includes("$77"));
});
