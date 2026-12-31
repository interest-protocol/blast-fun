/**
 * Home's shared behaviour on the phone (390x844) and the desktop (1440x900): where a first visit lands, the tabs,
 * lanes, views and filters, the live numbers of each kind of coin, the trade pop and ticker, the one-tap quick buy
 * through the stub wallet, and the desktop keys. Each area's own spec covers its controls in depth.
 */
import { openQuickBuySettings } from "../lib/quick-buy-settings.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ElementHandle, Locator, Page } from "playwright-core";

import { alive, COINS, CURVE_COIN, eventually, VIEWER, expectTradeReceipt, ONE_OF_EACH_KIND, openHome, showNewCoin, showNewOrder, waitForDesktopToolbar, waitForPress, stub, waitForToast, type Frame, type Home } from "../lib/home.ts";
import { STUB_URL } from "../lib/stub.ts";
import { POOL_COIN, poolOf } from "../stub/board.ts";
import { APP_HOME_PREFS_COOKIE } from "../../src/components/social/app-home/app-home-model.ts";

/** An open Top 10 puts Trending in the server's first answer; closed, the browser reads it once Trending opens. */
const TOP_CLOSED = { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ top: false })) };
/** Without the side panels the table has room for every column. */
const SIDE_CLOSED = { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ side: false })) };

const FRAMES: readonly Frame[] = ["phone", "desktop"];
const KINDS = Object.entries(ONE_OF_EACH_KIND);

const delayedPrices = (page: Page) => page.getByRole("button", { name: /Service status: .*Prices may be delayed/i });
// The words follow what is late: the first list, then the stream, then the list's own refresh.
const retainedBoard = (page: Page) => page.getByRole("button", {
  name: /^Service status: (Showing last available launches|Syncing · Prices may be delayed|Launches could not refresh\. Showing the last available data\.)$/,
});
const livePrices = (page: Page) => page.getByRole("dialog").getByText("Live", { exact: true });

const lanePill = (page: Page) => page.getByRole("radiogroup", { name: "Launch stage" });
const checkedLane = (page: Page) => lanePill(page).locator('[role="radio"][aria-checked="true"]').getAttribute("aria-label");
/** The selected Home list's name (a desktop tab also shows its key, on its own line); other tab rows on the screen do not count. */
const selectedTab = async (page: Page) =>
  (await page.getByRole("tablist", { name: "Home lists" }).getByRole("tab", { selected: true }).innerText()).split("\n")[0]!.trim();

test("desktop: Launches offers Retry when only one lane comes through", async (t) => {
  const home = await openHome(t, { frame: "desktop", homeHttpUnavailable: true, laneMode: "new-only" });
  await home.row("MOON").waitFor();
  await home.page.getByText("Home did not load", { exact: true }).first().waitFor();
  const retry = home.page.getByRole("button", { name: "Retry Launches", exact: true });
  await retry.waitFor();
  const newRead = home.page.waitForRequest((request) => new URL(request.url()).pathname === "/api/app/home");
  await retry.click();
  await newRead;
  await home.row("MOON").waitFor();
});

test("desktop: expired access keeps the warning and a way to reload inside Service status", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  await page.route(/\/api\/(social\/health|launchpad\/market\/ticket)$/, (route) => route.fulfill({ status: 401 }));
  await page.reload({ waitUntil: "domcontentloaded" });
  const dot = delayedPrices(page);
  await dot.locator('[data-tone="degraded"]').waitFor();
  await dot.press("Enter");
  const panel = page.getByRole("dialog");
  await panel.getByText(/Prices may be delayed/).waitFor();
  await panel.getByText(/Access required/).waitFor();
  await panel.getByRole("button", { name: "Reload" }).waitFor();
});

test("desktop: the price warning stays yellow while the fallback waits for visible rows", async (t) => {
  const { page, live } = await openHome(t, { frame: "desktop", reducedMotion: true, autoTicker: false });
  await live({ scope: "home:new" });
  await stub.laneMode("no-lanes");
  await page.addInitScript(() => {
    // A relay without lanes moves Home to row subscriptions. Hold every
    // row report so the test can inspect both sides of that handoff.
    const held: (() => void)[] = [];
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => {
          if (entries.some(({ target }) => target.hasAttribute("data-stat"))) {
            held.push(() => callback(entries, observer));
            Reflect.set(window, "__reportRows", () => held.splice(0).forEach((report) => report()));
          } else callback(entries, observer);
        }, options);
      }
    };
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const dot = delayedPrices(page);
  // A first join gets five seconds before the warning.
  await dot.waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => Reflect.has(window, "__reportRows"), undefined, { timeout: 20_000 });
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
  assert.ok(await dot.locator('[data-tone="degraded"]').isVisible(), "unmeasured rows are not a recovery");
  await page.evaluate(() => Reflect.get(window, "__reportRows")());
  await live({ scope: `pool:${poolOf(COINS.MOON!)}` });
  assert.ok(await dot.locator('[data-tone="degraded"]').isVisible());
});

for (const frame of FRAMES) {
  test(`${frame}: prices recover on the first retry after failed tickets`, async (t) => {
    const { page, live } = await openHome(t, { frame, reducedMotion: true });
    // Let the initial document finish connecting so all failures belong to the reload.
    await live({ scope: "home:new" });
    const attempts: number[] = [];
    const rowCounts: number[] = [];
    page.on("websocket", (socket) => {
      const url = new URL(socket.url());
      if (url.host !== new URL(STUB_URL).host) return;
      rowCounts.push(url.searchParams.getAll("pool").length);
      socket.on("framesent", ({ payload }) => {
        const message = JSON.parse(String(payload));
        if (message.op === "set") rowCounts.push(message.pools.length);
      });
    });
    // Quick retries can recover before the warning's five seconds are up, so the tickets fail until it shows.
    let failing = true;
    await page.route("**/api/launchpad/market/ticket", async (route) => {
      attempts.push(Date.now());
      if (failing) await route.abort();
      else await route.fallback();
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await delayedPrices(page).click({ timeout: 20_000 });
    failing = false;
    const failed = attempts.length;
    await livePrices(page).waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: "Service status: Services online" }).locator('[data-tone="healthy"]').waitFor();
    assert.equal(attempts.length, failed + 1, "the first ticket that gets through brings the prices back");
    assert.ok(rowCounts.length > 1 && rowCounts.every((count) => count === 0), "recovery uses shared lanes without row subscriptions");
  });
}

test("phone: price warnings stay tappable in the header without moving the five dock targets", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", theme: "light", signedIn: true, laneMode: "stale" });
  await page.setViewportSize({ width: 320, height: 640 });
  await row("MOON").waitFor();
  const dot = delayedPrices(page);
  // A first join gets five seconds before the warning.
  await dot.waitFor({ timeout: 20_000 });
  const header = page.locator("[data-phone-home] header.bar");
  const logo = await header.getByRole("link", { name: "Blast home" }).boundingBox();
  const button = await dot.boundingBox();
  const account = await header.locator('[data-header-account="signed-in"]').boundingBox();
  assert.ok(logo && button && account && button.width >= 44 && button.height >= 44);
  const nav = page.getByRole("navigation", { name: "Main" });
  const targets = () => nav.locator(":scope > a, :scope > button").evaluateAll(items => items.map(item => {
    const { x, y, width, height } = item.getBoundingClientRect();
    return { x, y, width, height };
  }));
  const before = await targets();
  assert.equal(before.length, 5);
  assert.ok(before.every(target => target.width >= 44 && target.height >= 44));
  const launch = await nav.getByRole("link", { name: "Launch a coin" }).boundingBox();
  assert.ok(launch && Math.abs(launch.x + launch.width / 2 - 160) < 1);
  assert.equal(await header.getByRole("button", { name: /Prices may be delayed/ }).count(), 1);
  assert.ok(logo.x + logo.width <= button.x && button.x + button.width <= account.x);
  assert.ok(account.x + account.width <= 320);
  await dot.tap();
  const panel = page.getByRole("dialog");
  await panel.getByText("Syncing · Prices may be delayed").waitFor();
  const box = await panel.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await nav.getByRole("link", { name: "Home" }).focus();
  await stub.laneMode("full");
  await dot.waitFor({ state: "hidden" });
  assert.equal(await header.getByRole("button", { name: /^Service status:/ }).count(), 0);
  assert.deepEqual(await header.locator('[data-header-account="signed-in"]').boundingBox(), account);
  assert.deepEqual(await targets(), before);
});

test("phone: fenced pools need actual prices before the recovery notice", async (t) => {
  const home = await openHome(t, { frame: "phone", laneMode: "no-lanes", autoTicker: false });
  const moon = home.row("MOON");
  await moon.waitFor();
  await home.live({ scope: `pool:${poolOf(COINS.MOON!)}` });
  const warning = delayedPrices(home.page);
  await warning.waitFor();
  await warning.click();
  // The stub sends a live fence immediately, but the first price only on a tick.
  for (const coin of Object.values(COINS)) {
    if (coin.lane === "new" && coin.symbol !== CURVE_COIN) await stub.tick({ symbol: coin.symbol, marketOnly: true });
  }
  assert.ok(await warning.isVisible(), "the last visible pool still lacks its price");
  await stub.tick({ symbol: CURVE_COIN, cap: 12500, marketOnly: true });
  await livePrices(home.page).waitFor();
  assert.equal(marketCap(await rowText(moon)), 12500, "the current price publishes with recovery");
});

test("tablet: opening the side ticket preserves the price plot and a single trade entry", async t => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  // The signed-in ticket also reads open orders. Keep the fixture entirely on loopback.
  await page.route("https://aftermath.finance/api/dca/active", route => route.fulfill({ json: [] }));
  await home.row("MOON").locator('a[href^="/coin/"]').first().click();
  const plot = page.locator("[data-kline-plot][data-timing-state=settled]").first();
  const dock = page.locator("[data-coin-trade-dock]");
  const ticket = page.locator('[aria-label="Trade"][data-coin-surface]');
  await plot.waitFor();
  let previous = 0;
  for (const width of [979, 980, 1024, 1279, 1280, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    const stacked = width < 1280;
    await (stacked ? dock : ticket).waitFor();
    assert.equal(await (stacked ? ticket : dock).count(), 0);
    // A new width can draw the plot again.
    await plot.waitFor();
    if (!stacked) await ticket.locator("[data-availability]").waitFor();
    const box = await plot.boundingBox();
    assert.ok(box && box.width > 640 && box.width >= previous * 0.9, `plot width at ${width}: ${box?.width}`);
    previous = box.width;
    if (stacked) {
      const bar = await dock.boundingBox();
      assert.ok(bar && box.y + box.height <= bar.y, "the dock clears the plot");
      assert.ok(Math.abs(box.x + box.width / 2 - bar.x - bar.width / 2) < 2, "the dock stays centered under the plot");
    }
    if (width === 1024) {
      await dock.getByRole("button", { name: "Buy" }).click();
      const sheet = page.getByRole("dialog", { name: /Trade/ });
      await sheet.waitFor();
      await sheet.locator("[data-availability]").waitFor();
      assert.doesNotMatch(await sheet.innerText(), /could not be shown/i);
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden" });
    }
  }
});

test("phone: opening a coin keeps Home visible with only a progress line", async t => {
  const { page, row, wallet } = await openHome(t, { frame: "phone", signedIn: true });
  const link = row("MOON").locator('a[href^="/coin/"]').first();
  await link.waitFor();
  const flights: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(url => url.pathname.startsWith("/coin/"), async route => {
    const headers = route.request().headers();
    if (headers.rsc) flights.push(headers["next-router-prefetch"] ?? "navigation");
    await promise;
    await route.continue();
  });
  // Sample through the response. A streamed fallback can remove Home for a single
  // paint even if Home is visible while the request is held.
  const transition = await page.evaluateHandle(() => {
    const frames = { blank: 0, loading: 0 };
    const sample = () => {
      if (document.querySelector("[data-coin-identity] h1")?.getClientRects().length) return;
      if (!document.querySelector("[data-list-row]")?.getClientRects().length) frames.blank++;
      if (document.querySelector('[aria-label="Opening coin"]')) frames.loading++;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return frames;
  });
  const progress = page.locator("[data-route-feedback]");
  try {
    await link.tap({ position: { x: 12, y: 20 } });
    await progress.waitFor();
    assert.equal(await progress.textContent(), "Opening MOON…");
    assert.ok(await link.isVisible());
    const bounds = await progress.boundingBox();
    assert.ok(bounds && bounds.y === 0 && bounds.height > 0 && bounds.height <= 3);
    assert.equal(await progress.evaluate(e => getComputedStyle(e).pointerEvents), "none");
    assert.equal(await progress.locator(":scope > :not(.sr-only)").count(), 0);
  } finally {
    resolve();
  }
  await page.locator("[data-kline-plot][data-timing-state=settled] canvas").first().waitFor();
  assert.deepEqual(await transition.jsonValue(), { blank: 0, loading: 0 });
  assert.equal(await progress.count(), 0);
  assert.deepEqual(flights, ["navigation"]);
  await page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Buy" }).click();
  const ticket = page.getByRole("dialog", { name: /Trade/ });
  await ticket.locator("[data-availability]").waitFor();
  assert.doesNotMatch(await ticket.innerText(), /could not be shown/i);
  assert.equal(wallet.requests().length, 0);
});

test("desktop: opening a coin clears the sticky header and Back restores the Home row", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop" });
  await page.setViewportSize({ width: 1024, height: 560 });
  // Use a row fully above the fixed dock so the browser does not scroll again on click.
  const link = row("MOON").locator('a[href^="/coin/"]').first();
  await link.waitFor();
  await page.evaluate(() => window.scrollTo({ top: 48, behavior: "instant" }));
  assert.equal(await page.evaluate(() => window.scrollY), 48);
  // The row's left edge: at this width its middle is under the Buy button.
  await link.click({ position: { x: 24, y: 12 } });
  await page.locator("[data-kline-plot][data-timing-state=settled] canvas").first().waitFor();
  const identity = page.locator("[data-coin-identity] h1:visible");
  await identity.waitFor();
  const header = await page.locator("header.bar:visible").boundingBox();
  const coin = await identity.boundingBox();
  assert.ok(header && coin && coin.y >= header.y + header.height, `coin at ${coin?.y} clears the ${header?.height}px desktop header`);
  await page.goBack({ waitUntil: "commit" });
  await link.waitFor();
  await eventually(() => page.evaluate(() => window.scrollY === 48), "Back restores the desktop row");
});

test("phone: opening a coin clears the sticky header and Back restores the Home row", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone" });
  // A small scroll leaves the route's top inside the header. A long feed can also
  // collapse to the height of the opening skeleton during navigation.
  for (const [symbol, top] of [["HALO", 48], ["DUNE", 566]] as const) {
    const link = row(symbol).locator('a[href^="/coin/"]').first();
    await link.waitFor();
    await page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), top);
    assert.equal(await page.evaluate(() => window.scrollY), top);
    // On the picture: Copy and Follow stand after the ticker, at the row's middle.
    await link.tap({ position: { x: 24, y: 24 } });
    // The coin page has no top bar on a phone: the coin itself starts the page.
    const identity = page.locator("[data-coin-identity] h1");
    await identity.waitFor();
    const coin = await identity.boundingBox();
    assert.ok(coin && coin.y >= 0, `${symbol} opens at the top of its page`);
    await eventually(async () => await page.locator("[data-shell-topbar]:visible").count() === 0, "a phone coin page has no top bar");
    await page.goBack({ waitUntil: "commit" });
    await link.waitFor();
    await eventually(() => page.evaluate(y => window.scrollY === y, top), `Back restores ${symbol}`);
  }
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a tab opens at its top, not where the one before was scrolled to`, async (t) => {
    const { page, row } = await openHome(t, { frame });
    if (frame === "desktop") await page.setViewportSize({ width: 1024, height: 420 });
    await waitForPress(page);
    await row("MOON").waitFor();
    await page.evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
    assert.equal(await page.evaluate(() => window.scrollY), 200);
    await page.getByRole("tab", { name: "Trending", exact: true }).filter({ visible: true }).click();
    await page.getByRole("tabpanel", { name: "Trending", exact: true }).waitFor();
    await eventually(() => page.evaluate(() => window.scrollY === 0), "Trending opens at its top");
  });
}

test("phone: Back from a followed coin restores Following and focus on that coin", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  const { page } = home;
  await home.row("MOON").waitFor();
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  await page.getByRole("button", { name: "Following", exact: true }).click();
  const following = page.getByRole("button", { name: "Following", pressed: true });
  await following.waitFor();
  const link = home.row("MOON").locator('a[href^="/coin/"]').first();
  await link.press("Enter");
  await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/coin/${COINS.MOON!.coinType}`, { timeout: 30_000 });
  await page.locator("[data-coin-page]").waitFor();
  await page.goBack({ waitUntil: "commit" });
  await following.waitFor();
  await eventually(() => link.evaluate((node) => document.activeElement === node), "focus returns to Paper Moon");
});

test("phone: Trending explains missing figures and leaves the chart clear on a narrow screen", async (t) => {
  const { page } = await openHome(t, { frame: "phone", cookies: TOP_CLOSED });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route((url) => url.pathname === "/api/social/home", async (route) => {
    const url = new URL(route.request().url());
    const answer = await fetch(new URL(url.pathname + url.search, STUB_URL));
    const payload = await answer.json();
    const coins = payload.coins as Record<string, unknown>[];
    const august = coins.find((coin) => coin.symbol === POOL_COIN);
    assert.ok(august, "the Trending fixture includes August");
    Object.assign(august, { change_24h_bps: null, fdv_usd: null, live_inputs: undefined, mobile_market: undefined });
    await route.fulfill({ json: payload });
  });
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const tab = page.getByRole("tabpanel", { name: "Trending", exact: true });
  const row = tab.locator("[data-list-row]").filter({ has: page.getByRole("link", { name: /August/ }) });
  const link = row.getByRole("link", { name: /August/ });
  await row.locator("svg.k-spark").waitFor();
  const summary = await link.ariaSnapshot();
  assert.match(summary, /No market cap read for August/);
  assert.match(summary, /unavailable|No trades|no reading yet|no full-window move/);
  assert.equal(await row.locator(".lr-mc").count(), 0, "a missing cap is never shown as zero");
  await checkPhoneChart(row);
});

async function checkPhoneChart(row: Locator) {
  const [main, chart, buy] = await Promise.all([
    row.locator(".k-row-main").boundingBox(),
    row.locator("svg.k-spark").boundingBox(),
    row.getByRole("button", { name: /buy/i }).boundingBox(),
  ]);
  assert.ok(main && chart && buy);
  assert.ok(main.x <= chart.x && chart.x + chart.width <= buy.x, "inline chart stays clear of Quick Buy");
}

/** Home's lanes say fast growth in the holder label; a loss is not said there. The phone also rotates its figures. */
async function expectHolders(row: Locator, frame: Frame, count: number, change?: number, paused = false) {
  const state = frame === "phone" && paused ? "attached" : "visible";
  const growth = change && change > 0 ? `, ${change} more in the last 5 minutes` : "";
  const label = `${count} holders${growth}`;
  if (change === undefined) await row.locator(`[title^="${count} holders"]`).waitFor({ state });
  else await row.getByTitle(label, { exact: true }).waitFor({ state });
}

type SeenPop = Readonly<{ row: string | null; animation: string }>;
type PopLog = { __pops: SeenPop[] };

/** Records each trade pop as it is added, with its row and animation, because a pop is gone after 1 s:
    a wait-then-read from the test can miss it on a busy machine. Rows are named with `nameRow` first. */
async function watchPops(page: Page) {
  await page.evaluate(() => {
    const log = window as unknown as PopLog;
    log.__pops = [];
    new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) {
        if (!(node instanceof Element)) continue;
        for (const pop of [node, ...node.querySelectorAll("[data-side][data-tier]")].filter((element) => element.matches("[data-side][data-tier]"))) {
          log.__pops.push({ row: pop.closest("[data-e2e-row]")?.getAttribute("data-e2e-row") ?? null, animation: getComputedStyle(pop).animationName });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

const nameRow = (row: Locator, name: string) => row.evaluate((element, value) => element.setAttribute("data-e2e-row", value), name);
const seenPops = (page: Page) => page.evaluate(() => (window as unknown as PopLog).__pops);
const popOn = async (page: Page, row: string) => {
  await page.waitForFunction((name) => (window as unknown as PopLog).__pops.some((pop) => pop.row === name), row);
  return (await seenPops(page)).filter((pop) => pop.row === row);
};

/** The coin link's accessible name includes the figures, including on phone rows labeled by siblings. */
async function rowText(row: Locator): Promise<string> {
  const link = row.locator("a[href^='/coin/']").first();
  return (await link.ariaSnapshot()).split("\n")[0] ?? "";
}

/** Shows the row on the phone: a coin of another stage needs that lane picked first. */
async function showRow(page: Page, frame: Frame, symbol: string) {
  if (frame !== "phone") return;
  const lane = COINS[symbol]!.lane;
  const name = lane === "new" ? "New" : lane === "graduating" ? "Bonding" : "Graduated";
  if ((await checkedLane(page)) !== name) await lanePill(page).getByRole("radio", { name }).click();
}

/** The row's market cap in dollars ("Market cap $17.8K" is 17800). */
function marketCap(text: string): number | undefined {
  const match = /market cap \$([\d.]+)([KMB]?)/i.exec(text);
  if (!match) return undefined;
  const unit = { K: 1e3, M: 1e6, B: 1e9 }[match[2]!.toUpperCase()] ?? 1;
  return Number(match[1]) * unit;
}

function waitForRowSlide(page: Page, row: ElementHandle<HTMLElement | SVGElement>) {
  return page.waitForFunction((node) => {
    const wrapper = node.closest("[data-list-row]");
    return wrapper?.getAnimations().some((animation) => animation.effect instanceof KeyframeEffect &&
      animation.effect.getKeyframes().some((keyframe) => typeof keyframe.translate === "string" && keyframe.translate !== "0px"));
  }, row);
}

test("phone: a long trader name leaves the amount, symbol and balance in view", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "about:blank" });
  await page.goto("/dev/ui/frame/phone-header-switcher", { waitUntil: "load" });
  await page.locator("[data-shell-strip] .tk-who").first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of [440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const heights = await page.locator("[data-shell-strip]").evaluateAll(strips => strips.map(strip => strip.getBoundingClientRect().height));
    assert.equal(new Set(heights).size, 1, `${width}px: a buy, a sell and a quiet market keep one height, not ${heights.join(", ")}`);
    const accounts = await page.locator("[data-shell-topbar] [data-header-account]").evaluateAll(nodes =>
      nodes.map(node => {
        const { x, width } = node.getBoundingClientRect();
        return [x, width];
      }));
    assert.equal(accounts.length, 4);
    for (const account of accounts) assert.deepEqual(account, accounts[0]);
    const lines = await page.locator("[data-shell-strip] a.tk-hit").evaluateAll(links => links.map(link => {
      const area = link.getBoundingClientRect();
      const parts = link.querySelectorAll(".tk-in .k-tile, .tk-in b");
      return parts.length === 3 && [...parts].every(part => {
        const box = part.getBoundingClientRect();
        return box.width > 0 && box.left >= area.left && box.right <= area.right && box.bottom <= area.bottom;
      });
    }));
    assert.deepEqual(lines, [true, true], width + "px buy and sale: the coin's picture, its symbol and the amount");
  }
});

test("phone: the portfolio button keeps its figures whole", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "about:blank" });
  await page.goto("/dev/ui/frame/phone-header-worst", { waitUntil: "load" });
  await page.locator("[data-shell-topbar] .mp.num").first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const buttons = await page.locator("[data-shell-topbar] .mp.num").evaluateAll((nodes) => nodes.map((button) => {
      const style = getComputedStyle(button);
      const cut = [...button.querySelectorAll(".mp-v, .mp-d")].some((part) => {
        const shown = part.getBoundingClientRect().width;
        return shown === 0 || part.scrollWidth > Math.ceil(shown);
      });
      return {
        text: button.textContent, cut, long: button.hasAttribute("data-long-pair"),
        fill: style.backgroundColor, shadow: style.boxShadow, chevron: button.querySelector("svg")?.getBoundingClientRect().width,
      };
    }));
    assert.equal(buttons.length, 5);
    for (const button of buttons) {
      assert.equal(button.cut, false, `${width}px ${button.text} is whole`);
      assert.equal(button.fill, "rgba(0, 0, 0, 0)");
      assert.equal(button.shadow, "none");
      // The narrowest slot keeps a long pair whole by dropping its chevron.
      assert.equal(!!button.chevron, width > 336 || !button.long, `${width}px ${button.text} chevron`);
    }
  }
});

test("phone: a trade message fills the row at one height, and only a long name is ever cut", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "about:blank" });
  const measure = async (id: string) => {
    await page.goto(`/dev/ui/frame/${id}`, { waitUntil: "load" });
    const pill = page.locator("[data-home-live-trade] .tk");
    await pill.waitFor();
    return pill.evaluate((element) => {
      const line = element.querySelector(".tk-in:not(.tk-out)")!;
      const who = line.querySelector(".tk-who")!;
      const box = element.getBoundingClientRect(), strip = element.closest("[data-home-live-trade]")!, room = getComputedStyle(strip);
      return {
        height: Math.round(box.height),
        fills: Math.abs(box.width - (strip.clientWidth - parseFloat(room.paddingInlineStart) - parseFloat(room.paddingInlineEnd))) < 1,
        // The coin's picture, its symbol, the amount and the verb.
        whole: [...line.querySelectorAll(".k-tile, b, .tk-who + span")].every((part) => {
          const mark = part.getBoundingClientRect();
          return part.scrollWidth <= part.clientWidth + 1 && mark.left >= box.left - 0.5 && mark.top >= box.top - 0.5 && mark.right <= box.right + 0.5 && mark.bottom <= box.bottom + 0.5;
        }),
        whoCut: who.scrollWidth > who.clientWidth,
      };
    });
  };
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const { height } = await measure("phone-ticker-kept");
    assert.ok(height >= 44, `${width}: ${height}px`);
    for (const id of ["phone-ticker-unnamed-sale", "phone-ticker-sale-result", "phone-ticker-long", "phone-ticker-worst"]) {
      const { whoCut, ...line } = await measure(id);
      assert.deepEqual(line, { height, fills: true, whole: true }, `${width}: ${id}`);
      if (id !== "phone-ticker-long" && id !== "phone-ticker-worst") assert.equal(whoCut, false, `${width}: ${id} names the trader whole`);
    }
    assert.equal(await page.getByRole("button", { name: "Trade details" }).count(), 0);
    await page.getByRole("link", { name: /9,999,999,999\.5 USDC/ }).waitFor();
  }
});

for (const frame of FRAMES) {
  test(`${frame}: a first visit lands on Launches with New first`, async (t) => {
    const home = await openHome(t, { frame });
    await home.row("MOON").waitFor();
    assert.equal(await selectedTab(home.page), "Launches");
    if (frame === "phone") assert.equal(await checkedLane(home.page), "New");
    else assert.equal(await home.page.locator("h3").first().innerText(), "New");
  });

  test(`${frame}: Graduated Launches rows show the covered buy and sell split from HTTP`, async (t) => {
    const home = await openHome(t, { frame });
    await showRow(home.page, frame, "AUG");
    const august = home.row("AUG");
    const split = august.getByRole("img", { name: "21 buys and 7 sells in the last 24 hours" });
    await split.waitFor();
    assert.deepEqual(await split.locator("span").allTextContents(), ["21", "7"]);
    const colors = await split.locator("span").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).color));
    assert.notEqual(colors[0], colors[1]);
  });

  for (const following of [0, 4]) {
    test(`${frame}: Following with no followed coin distinguishes ${following} followed people with no buys`, async (t) => {
      const home = await openHome(t, { frame, signedIn: true });
      const { page } = home;
      if (frame === "desktop") await waitForDesktopToolbar(page);
      await page.route("**/api/social/me/home/following*", (route) => {
        const data = route.request().postDataJSON();
        if (data.mode !== "coins") return route.fallback();
        const now = Date.now();
        return route.fulfill({ json: {
          mode: "coins", window: data.window, clock_ms: now, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 },
          following, coins: [], next_cursor: null, page: 1, pages: 1, total: 0,
        } });
      });
      await home.row("PICO").waitFor();
      const chip = page.getByRole("group", { name: "Filter launches" }).getByRole("button", { name: "Following" });
      await chip.click();
      if (following === 0) {
        await page.getByText("No coins or people followed yet").waitFor({ timeout: 30_000 });
        await page.getByRole("button", { name: "Find traders" }).click();
        const sheet = page.getByRole("dialog", { name: "Find traders" });
        await sheet.getByRole("group", { name: "People" }).waitFor();
        assert.equal(await sheet.getByRole("group", { name: "Coins" }).count(), 0);
        await sheet.getByRole("combobox").fill("zzzz");
        await sheet.getByText("No matching traders").waitFor();
        await sheet.getByRole("button", { name: "Start over" }).click();
        await sheet.getByRole("group", { name: "People" }).waitFor();
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "hidden" });
        await chip.click();
      } else {
        await page.getByText("No recent buys from people you follow", { exact: true }).waitFor();
        await page.getByRole("button", { name: "All coins", exact: true }).click();
      }
      await home.row("PICO").waitFor();
      assert.equal(new URL(page.url()).searchParams.has("followBuys"), false);
    });
  }

  test(`${frame}: Positions and Following toggle independently and clear back to all launches`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    const group = home.page.getByRole("group", { name: "Filter launches" });
    const positions = group.getByRole("button", { name: "Positions" });
    const following = group.getByRole("button", { name: "Following" });
    await home.row("PICO").waitFor();
    if (frame === "phone") {
      const first = await positions.boundingBox();
      const last = await following.boundingBox();
      const icon = await positions.locator("svg").boundingBox();
      const filter = await home.page.getByRole("button", { name: "New filters" }).boundingBox();
      assert.ok(first && last && icon && filter);
      const line = (await home.row("PICO").locator("img, svg").first().boundingBox())!;
      assert.ok(Math.abs(icon.x - line.x) <= 2, `the first icon stands over the coins' pictures: ${icon.x}, ${line.x}`);
      assert.ok(Math.abs(icon.x + filter.x + filter.width - home.page.viewportSize()!.width) <= 2, "the first icon and the last button stand on the page's two edges");
      assert.ok([first, last].every(({ width, height }) => height === 44 && width >= 44), "full touch targets");
      assert.ok(last.x >= first.x + first.width - 1 && filter.x >= last.x + last.width, "separate controls");
    }
    // MOON is held and bought by a followed trader. PICO is neither.
    for (const [button, held, followed] of [[positions, true, false], [following, true, true], [positions, false, true], [following, false, false]] as const) {
      await button.click();
      await group.getByRole("button", { name: "Positions", pressed: held }).waitFor();
      await group.getByRole("button", { name: "Following", pressed: followed }).waitFor();
      await home.row("PICO").waitFor({ state: held || followed ? "hidden" : "visible" });
      await home.row("MOON").waitFor();
    }
    await home.expectNoDialog();
  });

  test(`${frame}: Launches loads and updates over the socket when Home HTTP returns 503`, async (t) => {
    const home = await openHome(t, { frame, homeHttpUnavailable: true });
    const snapshot = await home.context.request.get("/api/app/home?window=24h&live_metrics=1");
    assert.equal(snapshot.status(), 503);

    await home.live({ scope: "home:new" });
    const moon = home.row("MOON");
    await moon.waitFor();
    await stub.tick({ symbol: "MOON", holders: 321, volume: 723 });
    await expectHolders(moon, frame, 321, 281);
    await moon.locator('[title="24h volume: $723"]').waitFor();
    const cap = await stub.tick({ symbol: "MOON", capPct: 20, marketOnly: true });
    await eventually(async () => {
      const shown = marketCap(await rowText(moon));
      return shown !== undefined && Math.abs(shown - cap.cap) / cap.cap < 0.006;
    }, "the price-only update changes market cap");
    await expectHolders(moon, frame, 321, 281);
    await moon.locator('[title="24h volume: $723"]').waitFor();

    await home.context.setOffline(true);
    await home.page.waitForFunction(() => !navigator.onLine);
    await moon.waitFor();
    const reconnected = home.page.waitForEvent("websocket", (socket) => new URL(socket.url()).host === new URL(STUB_URL).host);
    await home.context.setOffline(false);
    await reconnected;
    await home.live({ scope: "home:new" });
    await stub.tick({ symbol: "MOON", holders: 322, volume: 724 });
    await expectHolders(moon, frame, 322);
    await moon.locator('[title="24h volume: $724"]').waitFor();

    await stub.laneMode("no-lanes");
    await home.context.setOffline(true);
    await home.page.waitForFunction(() => !navigator.onLine);
    const fallback = home.page.waitForEvent("websocket", (socket) => new URL(socket.url()).host === new URL(STUB_URL).host);
    await home.context.setOffline(false);
    await fallback;
    await home.live({ scope: `pool:${poolOf(COINS.MOON!)}` });
    await retainedBoard(home.page).waitFor();
    await expectHolders(moon, frame, 322, undefined, true);
    await moon.locator('[title="24h volume: $724"]').waitFor({ state: frame === "phone" ? "attached" : "visible" });
  });

  test(`${frame}: a slow lane recovery warns without moving the next tap target`, async (t) => {
    const home = await openHome(t, { frame, laneMode: "stale", autoTicker: false });
    const row = home.row("MOON");
    await row.waitFor();
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await row.waitFor();
    const before = await row.boundingBox();
    assert.ok(before);
    const warning = delayedPrices(home.page);
    await warning.waitFor();
    assert.equal((await row.boundingBox())?.y, before?.y);
    const panel = home.page.getByRole("dialog");
    await warning.locator('[data-tone="degraded"]').waitFor();
    assert.equal(await home.page.locator("[data-stream-notice]").count(), 0);
    await warning.click();
    await panel.getByText("Syncing · Prices may be delayed", { exact: true }).waitFor();
    await panel.getByText("Services", { exact: true }).waitFor();
    if (process.env.E2E_ARTIFACTS) await home.page.screenshot({ scale: "css", path: `${process.env.E2E_ARTIFACTS}/${frame}-price-warning.png` });
    await stub.laneMode("full");
    await livePrices(home.page).waitFor();
    const online = home.page.getByRole("button", { name: "Service status: Services online" });
    await online.waitFor();
    await home.page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    if (frame === "phone") {
      await online.waitFor({ state: "hidden" });
      const logo = home.page.getByRole("link", { name: "Blast home", exact: true });
      await eventually(() => logo.evaluate(node => document.activeElement === node), "focus returns to the Home link after recovery");
    }
    await warning.waitFor({ state: "hidden" });
    await stub.tick({ symbol: "MOON", holders: 322, volume: 724 });
    await expectHolders(row, frame, 322);
    await home.page.evaluate(() => window.scrollBy(0, innerHeight));
    const next = home.page.locator("[data-list-row]").filter({ visible: true }).nth(10);
    await home.page.waitForFunction(() => window.scrollY > 150);
    const healthy = await next.boundingBox();
    assert.ok(healthy);
    await stub.laneMode("stale");
    await warning.waitFor();
    assert.equal((await next.boundingBox())?.y, healthy.y, "the interruption does not move the next action");
    const box = await warning.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= (await home.page.evaluate(() => innerHeight)), "the status dot stays in view after scrolling");
    await stub.laneMode("full");
    await warning.waitFor({ state: "hidden" });
  });

  test(`${frame}: a cold retained Launches snapshot says its data is stale`, async (t) => {
    const home = await openHome(t, { frame, homeHttpUnavailable: true, laneMode: "stale" });
    await home.row("MOON").waitFor();
    const stale = retainedBoard(home.page);
    await stale.waitFor();
    await stub.laneMode("full");
    await stale.waitFor({ state: "hidden" });
    await home.row("MOON").waitFor();
  });

  test(`${frame}: visible launch metrics keep moving while the lane publisher is stale`, async (t) => {
    const home = await openHome(t, { frame, homeHttpUnavailable: true, laneMode: "stale" });
    const stale = retainedBoard(home.page);
    await stale.waitFor();
    for (const [symbol, holders, volume] of [["MOON", 321, 723], ["SNOW", 322, 724], ["AUG", 323, 725]] as const) {
      await showRow(home.page, frame, symbol);
      const row = home.row(symbol);
      await row.waitFor();
      await home.live({ scope: `pool:${poolOf(COINS[symbol]!)}` });
      const updated = await stub.tick({ symbol, holders, volume, capPct: 20 });
      // A stale publisher freezes the phone's rotating slot. Both figures must update in place.
      // The five-minute growth runs out with the read it came from, so only the count is certain here.
      await expectHolders(row, frame, holders, undefined, true);
      const daily = row.locator(`[title="24h volume: $${volume}"]`);
      await daily.waitFor({ state: frame === "phone" ? "attached" : "visible" });
      if (frame === "phone") assert.ok(await daily.isVisible() || await row.locator(`[title^="${holders} holders"]`).isVisible());
      await eventually(async () => {
        const shown = marketCap(await rowText(row));
        return shown !== undefined && Math.abs(shown - updated.cap) / updated.cap < 0.006;
      }, async () => `${symbol} market cap near $${updated.cap} from the pool (row says "${await rowText(row)}")`);
    }
    if (frame === "desktop") {
      const tide = home.row("TIDE");
      await tide.scrollIntoViewIfNeeded();
      await home.live({ scope: `pool:${poolOf(COINS.TIDE!)}` });
      await stub.tick({ symbol: "TIDE", holders: 324, volume: 726 });
      await expectHolders(tide, frame, 324);
    }
    await stale.waitFor();
    await stub.tick({ symbol: "AUG", holders: 333, volume: 735 });
    await stub.laneMode("full");
    // Home's own read still fails here, and the status goes on saying so.
    await delayedPrices(home.page).waitFor({ state: "hidden" });
    const august = home.row("AUG");
    await expectHolders(august, frame, 333);
    await august.locator('[title="24h volume: $735"]').waitFor();
  });

  // Following is a chip on Trending now, not a tab (desktop.spec.ts covers it).
  test(`${frame}: the Launches, Trending and Posts tabs each open their list`, async (t) => {
    const home = await openHome(t, { frame });
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await home.row("MOON").waitFor();
    const list = home.page.getByRole("tablist", { name: "Home lists" });
    await home.page.evaluate(() => document.fonts.ready.then(() => undefined));
    const bounds = () => list.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => {
      const { x, y, width, height } = tab.getBoundingClientRect();
      return { x, y, width, height };
    }));
    const start = await bounds();
    for (const name of ["Theses", "Trending", "Launches", "Trending", "Theses", "Launches"]) {
      await list.getByRole("tab", { name, exact: true }).click();
      await eventually(async () => (await selectedTab(home.page)) === name, `${name} selected`);
      // The desktop's tab is a filled pill; the phone's has a line under its word.
      if (frame === "phone") assert.deepEqual(await list.getByRole("tab", { selected: true }).evaluate(async (tab) => {
        await Promise.all(tab.getAnimations({ subtree: true }).map((animation) => animation.finished));
        const label = tab.firstElementChild!;
        const text = label.getBoundingClientRect();
        const line = label.querySelector('[aria-hidden="true"]')!.getBoundingClientRect();
        return [line.x - text.x, line.width - text.width, line.height, getComputedStyle(tab).fontWeight];
      }), [0, 0, 2, "600"], "the line follows the rendered label");
      assert.deepEqual(await bounds(), start, "no target moves when the selected list changes");
    }
    await home.row("MOON").waitFor();
  });

  test(`${frame}: a row opens its coin page`, async (t) => {
    const home = await openHome(t, { frame });
    // The row's left edge: the coin link (the copy and quick-buy controls sit further right).
    await home.row("MOON").click({ position: { x: 24, y: 12 } });
    await home.page.waitForURL((url) => decodeURIComponent(url.pathname) === `/coin/${COINS.MOON!.coinType}`);
  });

  test(`${frame}: a team-verified coin shows the pink mark, an unverified one none`, async (t) => {
    const home = await openHome(t, { frame });
    const mark = (symbol: string) => home.row(symbol).locator("[data-coin-check] .k-vb");
    await mark("EMBER").first().waitFor();
    await home.row("MOON").waitFor();
    assert.equal(await mark("MOON").count(), 0);
  });

  test(`${frame}: live digits roll and the chart settles without moving the row`, async t => {
    const home = await openHome(t, { frame, signedIn: true });
    await home.row("MOON").waitFor();
    await showRow(home.page, frame, "AUG");
    const row = home.row("AUG");
    await row.waitFor();
    await home.live({ scope: "home:graduated" });
    await home.live({ scope: `pool:${poolOf(COINS.AUG!)}` });
    // Start from a complete quote after the first snapshot, including the comparison price.
    await stub.tick({ symbol: "AUG", cap: 151_000, change: 5.2, volume: 723 });
    await eventually(async () => (await rowText(row)).includes("5.2%"), "starting percentage");
    const resting = row.locator('[data-spark-tip][opacity="0"]');
    await resting.waitFor({ state: "attached" });
    const trace = await row.evaluateHandle(element => {
      const heights: number[] = [];
      const tip = element.querySelector("[data-spark-tip]")!;
      const observer = new MutationObserver(() => {
        if (Number(tip.getAttribute("opacity")) > 0) heights.push(element.getBoundingClientRect().height);
      });
      observer.observe(tip, { attributes: true });
      return { heights, observer, height: element.getBoundingClientRect().height };
    });
    for (const reduced of [false, true]) {
      await home.setReducedMotion(reduced);
      const change = reduced ? 4.2 : 7.1;
      await stub.tick({ symbol: "AUG", cap: reduced ? 148_000 : 178_000, change, volume: 724 });
      await eventually(async () => (await rowText(row)).includes(`${change}%`), "latest percentage");
      await resting.waitFor({ state: "attached" });
      const rolling = await row.locator(".k-delta .rl > span").evaluateAll(digits => digits.map(digit => {
        const { animationName, animationDuration } = getComputedStyle(digit);
        return animationName !== "none" && parseFloat(animationDuration) > 0.01;
      }));
      assert.deepEqual(rolling, [!reduced, !reduced], "only the two changed percentage digits roll");
      const samples = await trace.evaluate(({ heights, height }) => ({ heights: heights.splice(0), height }));
      assert.equal(samples.heights.length > 0, !reduced, "only full motion draws the endpoint");
      assert.ok(samples.heights.every(height => height === samples.height));
    }
    await trace.evaluate(({ observer }) => observer.disconnect());
  });

  test(`${frame}: price, market cap, holders and covered volume tick live for each kind of coin`, async (t) => {
    const home = await openHome(t, { frame });
    await home.row("MOON").waitFor();
    const change = frame === "phone" ? 33.3 : 27.1;
    const capPct = frame === "phone" ? 20 : 25;
    for (const [kind, symbol] of KINDS) {
      await showRow(home.page, frame, symbol);
      const row = home.row(symbol);
      await row.waitFor();
      await home.live({ scope: `home:${COINS[symbol]!.lane}` });
      const before = await rowText(row);
      const holders = 321;
      const volume = 723;
      const state = await stub.tick({ symbol, capPct, change, holders, volume });
      // The row rounds to its own precision ($17.8K, $178K): match the stub's cap within that rounding.
      await eventually(async () => {
        const now = await rowText(row);
        const shown = marketCap(now);
        return now !== before && shown !== undefined && Math.abs(shown - state.cap) / state.cap < 0.006 && now.includes(`${change}%`);
      }, async () => `${kind} ${symbol}: market cap near $${Math.round(state.cap)} and ${change}% (row says "${await rowText(row)}"; before "${before}")`);
      await expectHolders(row, frame, holders, 281);
      // A tracked-trade fallback carries its coverage in the label.
      await row.getByTitle(/^24h volume: \$723(?: \(tracked trades\))?$/).waitFor();
    }
    await home.context.setOffline(true);
    await home.page.waitForFunction(() => !navigator.onLine);
    const reconnected = home.page.waitForEvent("websocket", (socket) => new URL(socket.url()).host === new URL(STUB_URL).host);
    await home.context.setOffline(false);
    await reconnected;

    await showRow(home.page, frame, "MOON");
    const moon = home.row("MOON");
    await moon.waitFor();
    await home.live({ scope: "home:new" });
    await stub.tick({ symbol: "MOON", holders: 39, volume: 724 });
    await expectHolders(moon, frame, 39, -1);
    await moon.getByTitle(/^24h volume: \$724(?: \(tracked trades\))?$/).waitFor();
  });

  test(`${frame}: an incoming New coin moves existing rows with a short layout animation`, async (t) => {
    const home = await openHome(t, { frame, autoTicker: false, reducedMotion: false });
    const moon = home.row("MOON");
    await moon.waitFor();
    await home.live();
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    const original = await moon.elementHandle();
    assert.ok(original);
    const moving = waitForRowSlide(home.page, original);
    await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
    const comet = home.page.getByRole("link", { name: /Comet/ }).first();
    await showNewCoin(home.page, comet);
    await moving;
    assert.equal(await moon.evaluate((element, previous) => element === previous, original), true, "moving an existing row keeps its DOM identity");
    await home.page.waitForFunction((node) => node.closest("[data-list-row]")?.getAnimations().length === 0, original);
    const [existing, incoming] = await Promise.all([moon.boundingBox(), comet.boundingBox()]);
    assert.ok(existing && incoming && incoming.y < existing.y, "the incoming coin settles above the existing row");
  });

  test(`${frame}: Trending requires a confirmed list, then reports worker lag only in Service status`, async (t) => {
    const home = await openHome(t, { frame, autoTicker: false, reducedMotion: true, cookies: TOP_CLOSED });
    const { page } = home;
    const matchesTrending = (url: URL) => url.pathname === "/api/social/home";
    let recover = false;
    await page.route(matchesTrending, async (route) => {
      if (!recover) return route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } });
      const url = new URL(route.request().url());
      const answer = await fetch(new URL(url.pathname + url.search, STUB_URL));
      const payload = await answer.json();
      payload.as_of.lag_ms = 180_000;
      return route.fulfill({ json: payload });
    });
    if (frame === "desktop") await waitForDesktopToolbar(page);
    await home.live();
    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    const tab = page.getByRole("tabpanel", { name: "Trending", exact: true });
    const list = tab.locator("[data-list-row]");
    await stub.rank(["AUG", "MOON"]);
    // Daily rankings use server eligibility. A socket alone cannot confirm a filtered row.
    await page.getByRole("button", { name: "Service status: Trending unavailable" }).waitFor();
    assert.equal(await list.count(), 0);
    recover = true;
    await page.getByRole("button", { name: frame === "phone" ? /Retry Trending/ : "Try again" }).click();
    await list.first().waitFor();
    const lag = "Live data is 3 min behind.";
    const dot = page.getByRole("button", { name: /Service status: Trending .*3 min behind/ });
    await dot.locator('[data-tone="degraded"]').waitFor();
    assert.equal(await page.getByText(lag, { exact: false }).count(), 0);
    const before = await dot.boundingBox();
    await dot.click();
    const panel = page.getByRole("dialog", { name: "Service status" });
    await panel.getByText(lag, { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await page.unroute(matchesTrending);
    await page.getByRole("tab", { name: "Launches", exact: true }).click();
    const online = page.getByRole("button", { name: "Service status: Services online" });
    await online.waitFor({ state: frame === "phone" ? "hidden" : "visible" });
    await dot.waitFor({ state: "hidden" });
    if (frame === "desktop") assert.deepEqual(await online.boundingBox(), before);
  });

  // The table sorts by volume, whose rank the socket keeps live. The phone has no such sort: its 24h list is the day's gainers in the read's own order, and the socket only refreshes the figures.
  test(`${frame}: 24-hour Trending ${frame === "desktop" ? "rows slide to their new volume ranks" : "keeps its order and refreshes its figures"} on the socket`, async (t) => {
    const home = await openHome(t, { frame, autoTicker: false, reducedMotion: false, cookies: SIDE_CLOSED });
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await home.row("MOON").waitFor();
    await home.live();
    await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
    await home.page.mouse.move(0, 0);
    const tab = home.page.getByRole("tabpanel", { name: "Trending", exact: true });
    const list = tab.locator("[data-list-row]");
    const coinName = (name: string) => tab.getByRole("link", { name: new RegExp(name) }).first();
    const first = () => list.first().locator("a[href^='/coin/']").first().ariaSnapshot();
    await coinName("Paper Moon").waitFor();
    // The viewport loads a second page. A rank predating that read is stale.
    await list.nth(frame === "phone" ? 10 : 12).waitFor({ state: "attached" });
    const ranks = frame === "desktop";
    const rowOf = (name: string) => list.filter({ has: home.page.getByRole("link", { name: new RegExp(name) }) }).first();
    const august = rowOf("August");
    const leads = (name: string, why: string) => eventually(async () => (await first())?.includes(name) ?? false, async () => `${why}, found ${await first()}`);
    if (ranks) {
      const sorted = home.page.waitForResponse((response) => /\/home\?/.test(response.url()) && !/gainers/i.test(response.url()));
      await tab.getByRole("button", { name: /^Sort by .*volume/i }).click();
      await sorted;
    }
    await stub.rank(["AUG", "MOON"]);
    if (ranks) await leads("August", "the first socket rank puts August first");
    const liquidity = tab.locator(frame === "phone"
      ? 'a[aria-description*="Cetus pool liquidity: $90K"]'
      : '[title="Cetus pool liquidity: $90K"]');
    if (frame === "desktop") {
      // A narrow table drops liquidity.
      await home.page.setViewportSize({ width: 1100, height: 900 });
      await liquidity.waitFor({ state: "hidden" });
      assert.equal(await liquidity.count(), 1, "the figure is only hidden");
      await home.page.setViewportSize({ width: 1728, height: 900 });
    }
    await liquidity.waitFor();
    assert.equal(await liquidity.count(), 1, "only the coin with indexed reserves shows liquidity");
    await home.live({ scope: `pool:${poolOf(COINS.AUG!)}` });
    await stub.tick({ symbol: "AUG", tapeTrades: { buys: 18, sells: 6 } });
    const split = frame === "phone"
      ? tab.locator('a[aria-description$="18 buys and 6 sells in the last 24 hours"]')
      : tab.locator('[title$="18 buys and 6 sells in the last 24 hours"]:visible');
    await split.waitFor();
    if (frame === "desktop") {
      await home.live({ scope: `pool:${poolOf(COINS.MOON!)}` });
      await stub.tick({ symbol: "MOON", tapeTrades: { buys: 12, sells: 3 } });
      await tab.locator('[data-tr="MOON"] [data-buys="80"]').waitFor();
    }
    await stub.tick({ symbol: "AUG", capPct: 0, marketOnly: true });
    await split.waitFor();
    const augustChart = august.locator("svg.k-spark path.ln");
    const history = await augustChart.getAttribute("d");
    assert.ok(history, "Trending has a chart from the HTTP price history");
    await stub.tick({ symbol: "AUG", capPct: 20 });
    await eventually(async () => (await augustChart.getAttribute("d")) !== history, "the live price extends the chart");
    if (frame === "phone") {
      // A coin without price history draws its last line, never an empty chart.
      await rowOf("Paper Moon").locator("svg.k-spark").waitFor();
      await home.page.setViewportSize({ width: 320, height: 640 });
      await checkPhoneChart(august);
      assert.match(await coinName("August").getAttribute("aria-description") ?? "", /Price \$/);
    }
    const original = await coinName("Paper Moon").elementHandle();
    assert.ok(original);
    const readsBefore = (await stub.log()).filter((line) => line.startsWith("GET /api/social/home")).length;
    const moving = ranks ? waitForRowSlide(home.page, original) : undefined;
    await stub.rank(["MOON", "AUG"], { MOON: { buys: 21, sells: 7 } }, { AUG: { usd: "14.25", usd_complete: false } });
    await moving;
    const rankSplit = (buys: number) => frame === "phone"
      ? tab.locator(`a[aria-description$="${buys} buys and 7 sells in the last 24 hours"]`)
      : tab.locator(`[title$="${buys} buys and 7 sells in the last 24 hours"]:visible`);
    await rankSplit(21).waitFor();
    const shortVolume = august.locator(frame === "phone"
      ? 'a[aria-description*="$14.25 priced subtotal of the volume"]'
      : '[title^="$14.25 priced subtotal of the volume"]:visible');
    await shortVolume.waitFor();
    if (frame === "desktop") await tab.locator('[data-tr="MOON"] [data-buys="75"]').waitFor();
    await leads("Paper Moon", "the second socket rank puts Paper Moon first");
    assert.equal(await coinName("Paper Moon").evaluate((element, previous) => element === previous, original), true);
    await stub.rank(["MOON", "AUG"], { MOON: { buys: 21, sells: 7 } }, { AUG: { usd: "0", usd_complete: true } });
    await shortVolume.waitFor({ state: "detached" });
    // The 24h zero-trade filter trusts HTTP for eligibility and total. A short or empty
    // unfiltered socket list can reorder eligible coins but cannot add or remove any.
    const eligible = await list.count();
    if (ranks) {
      await stub.rank(["AUG"]);
      await leads("August", "a partial rank moves August up");
      assert.equal(await list.count(), eligible);
      await stub.rank([]);
      await leads("Paper Moon", "an empty rank restores HTTP order");
      assert.equal(await list.count(), eligible);
    }
    assert.equal((await stub.log()).filter((line) => line.startsWith("GET /api/social/home")).length, readsBefore);
    await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
    await stub.rank(["COMET", "AUG", "MOON"], { MOON: { buys: 22, sells: 7 } });
    // The new count says this snapshot has arrived.
    await rankSplit(22).waitFor();
    // The phone keeps the read's order.
    await leads(ranks ? "August" : "Paper Moon", "only an eligible coin leads");
    assert.equal(await coinName("Comet").count(), 0, "a socket-only coin cannot bypass the 24h filter");
    await coinName("Paper Moon").waitFor();
    if (frame === "phone") {
      // An hour has too few points of its own, so the day's line stands in, without the hour's colour.
      await home.page.getByRole("radio", { name: "1 hour", exact: true }).click();
      await august.locator('svg.k-spark[data-trend="flat"]').waitFor();
    }
  });

  /** A trade's amount as its line names it: dollars at the stub's $3.20 a SUI once they are known, with the exact amount on the phone. */
  const paid = (sui: number) => {
    const dollars = (sui * 3.2).toFixed(2).replace(".00", "");
    return `(?:\\$${dollars}(?: \\(${sui} SUI\\))?|${sui} SUI)`;
  };

  test(`${frame}: Trending shows verified DEX buys and sells and enriches a fill in place`, async (t) => {
    const home = await openHome(t, { frame, autoTicker: false, reducedMotion: false });
    const coin = COINS.AUG!;
    const socketHost = new URL(STUB_URL).host;
    let ready = false;
    let watching = false;
    let revealWallet: (() => void) | undefined;
    let sendAggregateBuy: (() => void) | undefined;
    let sendResidualBuy: (() => void) | undefined;
    let sendOlderBuy: (() => void) | undefined;
    await home.page.routeWebSocket((url) => url.host === socketHost && url.pathname === "/v1/socket", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((raw) => {
        const request = JSON.parse(String(raw));
        if (request.op === "set" && request.trade_cues && request.price_coins?.includes(coin.coinType)) watching = true;
        server.send(raw);
      });
      server.onMessage((raw) => {
        const message = String(raw);
        if (message.startsWith("event: status") && message.includes('"state":"fresh"')) ready = true;
        const activity = /^event: hint\ndata: (.+)/.exec(message);
        const hint = activity && JSON.parse(activity[1]!);
        if ((hint?.kind !== "trade_buy" && hint?.kind !== "trade_sell") || hint.coin_type !== coin.coinType) {
          socket.send(raw);
          return;
        }
        const cue = {
          source: "coin_swap",
          coin_type: hint.coin_type,
          cursor: hint.activity_id,
          side: hint.kind === "trade_buy" ? "buy" : "sell",
          timestamp_ms: hint.timestamp_ms,
          pool_key: poolOf(coin),
          quote_type: hint.quote_type,
          quote_atoms: hint.quote_atoms,
          usd: null,
        };
        const send = (trade: typeof cue & { actor?: string }) => socket.send(`event: trade_cue\ndata: ${JSON.stringify(trade)}\n\n`);
        if (cue.side === "sell") {
          if (hint.quote_atoms === "9000000000") {
            socket.send(`event: hint\ndata: ${JSON.stringify({ ...hint, venue: "aftermath", quote_atoms: undefined, quote_type: undefined })}\n\n`);
            socket.send(`event: trade_cue\ndata: ${JSON.stringify({ ...cue, source: undefined, pool_key: undefined, usd: "5" })}\n\n`);
          } else {
            send({ ...cue, actor: hint.actor });
          }
          return;
        }
        send(cue);
        const actorHint = { ...hint, quote_atoms: undefined, quote_type: undefined, usd: undefined };
        const sendHint = (value: typeof hint) => socket.send(`event: hint\ndata: ${JSON.stringify(value)}\n\n`);
        revealWallet = () => sendHint(hint.fees ? hint : actorHint);
        sendAggregateBuy = () => sendHint({
          ...hint, activity_id: `${cue.cursor.split(":").slice(0, 2).join(":")}:4294967295:0`,
          quote_atoms: "4000000000",
        });
        sendResidualBuy = () => sendHint({
          ...hint, activity_id: `${cue.cursor.split(":").slice(0, 2).join(":")}:4294967295:1`,
          quote_atoms: "3000000000", fees: undefined,
        });
        const checkpoint = BigInt(cue.cursor.split(":", 1)[0]!);
        sendOlderBuy = () => send({ ...cue, cursor: `${checkpoint - 1n}:0:0:0`, quote_atoms: "5000000000" });
      });
    });
    await home.page.reload({ waitUntil: "domcontentloaded" });
    // A full reload recompiles and reconnects: the same 20 s budget as `home.live()`.
    await eventually(() => ready, "the reloaded Home socket is live", 20_000);
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
    await home.page.mouse.move(0, 0);
    const trending = home.page.getByRole("tabpanel", { name: "Trending", exact: true });
    await trending.getByRole("link", { name: /Paper Moon/ }).first().waitFor();
    await stub.rank(["AUG", "MOON"]);
    await trending.getByRole("link", { name: /August/ }).first().waitFor();
    await eventually(() => watching, "Trending has subscribed to August trade cues");

    await stub.emitTrade({ symbol: "AUG", side: "buy", sui: 0.000000001, fees: { quote: "0", meme: "10000000" } });
    const ticker = home.page.getByRole("link", { name: /bought 0\.000000001 SUI of August/ });
    await ticker.waitFor();
    assert.match((await ticker.getAttribute("aria-label")) ?? "", /^A trader bought/);
    const line = ticker.locator(".tk-in").first();
    const animation = await line.getAttribute("class");
    const pop = trending.locator("[data-trade-rise]");
    await pop.waitFor();
    await pop.waitFor({ state: "detached" });

    assert.ok(revealWallet);
    revealWallet();
    await home.page.getByRole("link", { name: /^0x77…7771 bought 0\.000000001 SUI of August/ }).waitFor();
    assert.match((await ticker.getAttribute("aria-description")) ?? "", / UTC$/);
    assert.equal(await line.getAttribute("class"), animation, "enriching the same buy keeps its ticker animation");
    assert.equal(await pop.count(), 0, "the second source did not flash the trade again");
    assert.ok(sendAggregateBuy);
    sendAggregateBuy();
    assert.ok(sendOlderBuy);
    sendOlderBuy();
    await pop.waitFor();
    assert.match((await ticker.getAttribute("aria-label")) ?? "", /^0x77…7771 bought/, "an aggregate or an older trade cannot replace the physical buy");

    assert.ok(sendResidualBuy);
    sendResidualBuy();
    const residual = home.page.getByRole("link", { name: new RegExp(`bought ${paid(3)} of August`) });
    await residual.waitFor();
    assert.doesNotMatch((await residual.getAttribute("aria-description")) ?? "", /Trade fee/, "an unknown fee is left out, not reported as missing");
    assert.equal(await ticker.count(), 0, "the independent residual has its own amount and fee coverage");

    await stub.emitTrade({ symbol: "AUG", side: "sell", sui: 7 });
    const sale = home.page.getByRole("link", { name: new RegExp(`^0x77…7771 sold August for ${paid(7)}`) });
    await sale.waitFor();
    const details = /^(Cetus|Bluefin) · .+ UTC$/;
    assert.match((await sale.getAttribute("aria-description")) ?? "", details);
    assert.equal(await ticker.count(), 0, "the newer sell replaces the buy");
    if (frame === "phone") {
      await home.page.setViewportSize({ width: 320, height: 640 });
      assert.equal(await home.page.getByRole("button", { name: "Trade details" }).count(), 0);
      assert.equal(await home.page.getByRole("button", { name: "Sound", exact: true }).count(), 0);
      await stub.emitTrade({ symbol: "AUG", side: "sell", sui: 8 });
      await home.page.getByRole("link", { name: new RegExp(`sold August for ${paid(8)}`) }).waitFor();
      const lastSale = home.page.getByRole("link", { name: new RegExp(`sold August for ${paid(8)}`) });
      // The header's hidden placeholder has a strip of its own.
      const trade = home.page.locator("[data-home-live-trade]").filter({ visible: true });
      const slotBounds = async () => {
        const box = await trade.boundingBox();
        assert.ok(box);
        return [box.x, box.y, box.width, box.height].map(Math.round);
      };
      const slot = await slotBounds();
      const timer = trade.locator("[data-buy-lifetime]");
      await timer.waitFor({ state: "attached" });
      await timer.waitFor({ state: "detached", timeout: 12_000 });
      await lastSale.waitFor();
      const topTen = home.page.getByRole("list", { name: "Top 10 trending coins" });
      await topTen.waitFor();
      const quoteFits = await topTen.evaluate(strip => {
        const first = strip.querySelector("li a");
        const change = first?.querySelector(".k-delta")?.getBoundingClientRect();
        const tile = first?.querySelector(".k-tile")?.getBoundingClientRect();
        return change && tile && change.width > 0 && tile.width > 0 && tile.width === tile.height
          && change.right <= strip.getBoundingClientRect().right + 1;
      });
      assert.ok(quoteFits, "the first coin has a square icon and its whole percentage fits at 320px");
      assert.deepEqual(await slotBounds(), slot, "the newest trade stays, in the same slot");
      const tabs = await home.page.getByRole("tab", { name: "Launches", exact: true }).boundingBox();
      await home.page.getByRole("tab", { name: "Launches", exact: true }).click();
      await topTen.waitFor();
      assert.deepEqual(await home.page.getByRole("tab", { name: "Launches", exact: true }).boundingBox(), tabs, "the tabs stay put");
      await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
      await home.row("AUG").waitFor();
      await home.live();
    } else {
      assert.match((await sale.getAttribute("title")) ?? "", details);
    }
    await stub.emitTrade({ symbol: "AUG", side: "sell", sui: 9 });
    // This one comes with its own dollars.
    const later = home.page.getByRole("link", { name: /^0x77…7771 sold August for \$5\b/ });
    await later.waitFor();
    assert.match((await later.getAttribute("aria-description")) ?? "", /^Aftermath · .+ UTC$/);
  });

  test(`${frame}: the trade pop fires only on a real trade and the ticker rolls on buys and sells`, async (t) => {
    const home = await openHome(t, { frame });
    await home.row("MOON").waitFor();
    await home.live();
    // The streamed rows can be replaced when the desktop board takes over.
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await nameRow(home.row("MOON"), "MOON");
    await nameRow(home.row("HALO"), "HALO");
    await watchPops(home.page);

    await stub.tick({ symbol: "MOON", capPct: 5 });
    await home.page.waitForTimeout(800);
    assert.deepEqual(await seenPops(home.page), [], "a price frame alone pops nothing");

    await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5, fees: { quote: "3000000", meme: "0" } });
    const [moonPop] = await popOn(home.page, "MOON");
    assert.deepEqual((await seenPops(home.page)).map((pop) => pop.row), ["MOON"], "one trade, one pop, on its own row");
    assert.match(moonPop?.animation ?? "", /rise/, "the amount rises beside the price");
    const ticker = home.page.getByRole("link", { name: new RegExp(`bought ${paid(5)} of Paper Moon`) });
    await ticker.waitFor();
    assert.ok(await ticker.evaluate((element) => element.getAnimations({ subtree: true }).some((animation) =>
      animation.effect?.getTiming().duration === 8_000)), "the visible buy has a progress line");
    assert.match((await ticker.getAttribute("aria-description")) ?? "", / UTC$/);

    await stub.emitTrade({ symbol: "PICO", side: "sell", sui: 7 });
    await home.page.getByRole("link", { name: new RegExp(`sold Pico for ${paid(7)}`) }).waitFor();

    await home.setReducedMotion(true);
    await stub.emitTrade({ symbol: "HALO", side: "buy", sui: 9 });
    const [haloPop] = await popOn(home.page, "HALO");
    assert.equal(haloPop?.animation, "none", "reduced motion shows the amount without movement");
    const lastBuy = home.page.getByRole("link", { name: new RegExp(`bought ${paid(9)} of Halo`) });
    await lastBuy.waitFor();
    const moving = await home.page.locator(".tk-in").evaluateAll((els) => els.map((e) => getComputedStyle(e)).filter((style) => style.display !== "none" && style.animationName !== "none").map((style) => style.animationName));
    assert.deepEqual(moving, [], "reduced motion: the ticker line does not roll");
    // The phone's line keeps the newest trade, with its age. The desktop's Live panel holds the older ones.
    if (frame === "phone") await home.page.locator("[data-buy-lifetime]").first().waitFor({ state: "detached", timeout: 12_000 });
    else await lastBuy.waitFor({ state: "detached", timeout: 12_000 });
    await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
    await home.page.getByRole("tab", { name: /^Launches\b/ }).click();
    assert.equal(await lastBuy.count(), frame === "phone" ? 1 : 0, "changing lists neither replays nor drops a trade");
  });

  test(`${frame}: quick buy signed out goes to sign in and sends nothing`, async (t) => {
    const home = await openHome(t, { frame });
    await showRow(home.page, frame, "AUG");
    await home.row("AUG").waitFor();
    await home.quickBuy("AUG");
    await home.page.waitForURL((url) => url.pathname === "/sign-in" && url.searchParams.get("next") === "/");
    assert.deepEqual(await stub.trades(), []);
    assert.deepEqual(home.wallet.requests(), []);
  });

  test(`${frame}: one tap buys: the wallet asks at once, the pill waits in place, approve shows the win`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await showRow(home.page, frame, "AUG");
    await home.row("AUG").waitFor();
    await home.live();
    const pill = home.buyButton("AUG");
    const spend = /^Quick buy ([\d.]+ SUI) of /i.exec(await pill.getAttribute("aria-label") ?? "")?.[1];
    assert.ok(spend, "the displayed Quick Buy amount is in SUI");
    const width = (await pill.boundingBox())!.width;

    if (frame === "desktop") {
      await home.row("AUG").hover();
      await pill.hover();
      await pill.focus();
      assert.deepEqual(await stub.trades(), [], "hover and focus never start a trade");
      assert.deepEqual(home.wallet.requests(), []);
    }
    await home.quickBuy("AUG");
    const request = await home.wallet.next(15_000);
    assert.equal(request.kind, "signTransaction");
    await home.expectNoDialog();
    assert.equal(await pill.getAttribute("aria-busy"), "true", "the pill is busy while the wallet asks");
    assert.ok(Math.abs((await pill.boundingBox())!.width - width) < 1, "the busy pill keeps its width");

    const receipt = home.page.locator("[data-sonner-toast]", { hasText: /Bought\s+.?\s*AUG/ });
    await Promise.all([
      home.wallet.approve(),
      home.row("AUG").locator('[data-side="buy"][data-tier]').waitFor({ timeout: 15_000 }),
      receipt.waitFor({ timeout: 15_000 }),
    ]);
    if (frame === "desktop") {
      // Hover pauses the receipt while we check the link and the live ticker together.
      const box = await receipt.boundingBox();
      assert.ok(box);
      await home.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    }
    const fill = await expectTradeReceipt(home.page, /Bought\s+.?\s*AUG/, request);
    assert.equal(await receipt.filter({ visible: true }).count(), 1);
    const receiptBox = await fill.boundingBox();
    const dock = await (frame === "phone" ? lanePill(home.page) : home.page.locator("[data-shell-dock]")).boundingBox();
    const height = home.page.viewportSize()!.height;
    assert.ok(receiptBox && dock && receiptBox.y > height / 2 && receiptBox.y + receiptBox.height <= dock.y,
      "the receipt appears at the bottom, above the trading controls");
    await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
    const ticker = home.page.locator("[data-home-live-trade]").filter({ visible: true });
    await ticker.waitFor();
    assert.equal(await fill.isVisible(), true, "the receipt and public ticker can appear together");
    assert.ok((await fill.innerText()).replace(/\s+/g, " ").includes(`AUG for ${spend}`), "the receipt confirms the amount shown before signing");
    assert.deepEqual((await stub.trades()).map((trade) => trade.kind), ["quote", "sponsor", "execute"]);
    await eventually(async () => (await pill.getAttribute("aria-busy")) !== "true", "the pill is free again");
  });

  test(`${frame}: a curve buy shows the signed transaction on the selected explorer`, async (t) => {
    const walletIdentity = Promise.withResolvers<void>();
    t.after(() => walletIdentity.resolve());
    const home = await openHome(t, { frame, signedIn: true, explorer: "suivision", holdWalletIdentity: walletIdentity.promise });
    await showRow(home.page, frame, "MOON");
    await home.row("MOON").waitFor();
    await home.live();
    const buy = home.buyButton("MOON");
    await eventually(async () => Boolean(await buy.getAttribute("data-wallet-pending")), "Quick Buy explains why it is waiting for the signing wallet");
    const description = await buy.evaluate((element) => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent);
    assert.equal(description, "Loading your Blast wallet");
    if (frame === "phone") await buy.tap();
    else {
      await home.row("MOON").hover();
      await buy.click();
    }
    await waitForToast(home.page, /Loading your Blast wallet/);
    if (frame === "phone") {
      await home.page.getByRole("radio", { name: "Show as grid" }).click();
      await home.row("MOON").and(home.page.locator(".lg-cw")).waitFor();
      assert.ok(await buy.getAttribute("aria-describedby"));
      await home.page.locator("[data-sonner-toast]").filter({ hasText: /Loading your Blast wallet/ }).waitFor({ state: "hidden" });
      await buy.tap();
      await waitForToast(home.page, /Loading your Blast wallet/);
    }
    assert.equal(await home.page.getByText("Your Blast wallet is unavailable. Try again.").count(), 0);
    assert.deepEqual(home.wallet.requests(), []);
    assert.deepEqual(await stub.trades(), []);
    walletIdentity.resolve();
    await home.quickBuy("MOON");
    const request = await home.wallet.next(15_000);
    await home.wallet.approve();
    await expectTradeReceipt(home.page, /Bought\s+.?\s*MOON/, request, "suivision");
  });

  test(`${frame}: a signer the account does not list reconnects on the tap, then the next tap buys`, async (t) => {
    const linked = Promise.withResolvers<void>();
    t.after(() => linked.resolve());
    const home = await openHome(t, { frame, signedIn: true, unlistedSigner: { until: linked.promise } });
    await showRow(home.page, frame, "MOON");
    await home.row("MOON").waitFor();
    await home.live();
    await home.quickBuy("MOON");
    await waitForToast(home.page, /Reconnecting your Blast wallet/);
    const buy = home.buyButton("MOON");
    await eventually(async () => Boolean(await buy.getAttribute("data-wallet-pending")), "the ⚡ waits while the tap reconnects");
    assert.equal(await home.page.getByText("Your Blast wallet is unavailable. Try again.").count(), 0);
    assert.deepEqual(home.wallet.requests(), []);
    assert.deepEqual(await stub.trades(), []);
    // The account now lists the signer: the reconnect lands and the next tap buys.
    linked.resolve();
    await home.quickBuy("MOON");
    await home.wallet.next(15_000);
    await home.wallet.approve();
    await eventually(async () => (await stub.trades()).some((trade) => trade.kind === "execute"), "the second tap bought");
  });

  test(`${frame}: a reconnect whose read fails says so, and the next tap reads again`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, unlistedSigner: { failRereads: true } });
    await showRow(home.page, frame, "MOON");
    await home.row("MOON").waitFor();
    await home.live();
    await home.quickBuy("MOON");
    await waitForToast(home.page, /couldn.t load\. Tap ⚡ to try again\./);
    const buy = home.buyButton("MOON");
    await eventually(async () => !(await buy.getAttribute("data-wallet-pending")), "the failed reconnect finished");
    const reread = home.page.waitForResponse((response) => new URL(response.url()).searchParams.get("identity") === "1");
    await home.quickBuy("MOON");
    await reread;
    await waitForToast(home.page, /couldn.t load\. Tap ⚡ to try again\./);
    assert.equal(await home.page.getByText(/isn.t on your Blast account/).count(), 0, "an outage never asks to sign in again");
    assert.deepEqual(home.wallet.requests(), []);
    assert.deepEqual(await stub.trades(), []);
  });

  test(`${frame}: a signer a reconnect cannot fix asks to sign in again`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, unlistedSigner: {} });
    await showRow(home.page, frame, "MOON");
    await home.row("MOON").waitFor();
    await home.live();
    const reread = home.page.waitForResponse((response) => new URL(response.url()).searchParams.get("identity") === "1");
    await home.quickBuy("MOON");
    await waitForToast(home.page, /Reconnecting your Blast wallet/);
    await reread;
    const buy = home.buyButton("MOON");
    await eventually(async () => !(await buy.getAttribute("data-wallet-pending")), "the reconnect finished");
    await home.quickBuy("MOON");
    await waitForToast(home.page, /isn.t on your Blast account\. Sign in again to trade\./);
    assert.deepEqual(home.wallet.requests(), []);
    assert.deepEqual(await stub.trades(), []);
    // The action signs out first, then opens sign-in: a fresh sign-in pairs the wallet again.
    await home.page.locator("[data-sonner-toast]").getByRole("button", { name: "Sign in" }).click();
    await home.page.getByRole("heading", { name: "Join Blast" }).waitFor({ timeout: 20_000 });
  });

  test(`${frame}: rejecting the wallet shows the error and sends nothing on`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    await showRow(home.page, frame, "AUG");
    await home.row("AUG").waitFor();
    // A tap before the page is live (hydrated, socket open) is lost under next dev, as in the approve test above.
    await home.live();
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await home.quickBuy("AUG");
    await home.wallet.next(15_000);
    await home.wallet.reject();
    await waitForToast(home.page, /didn.t confirm it/i, 10_000);
    assert.deepEqual((await stub.trades()).map((trade) => trade.kind), ["quote", "sponsor"]);
  });
}

test("phone: the lane pill switches New, Bonding and Graduated", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.row("MOON").waitFor();
  for (const [name, symbol] of [["Bonding", "SNOW"], ["Graduated", "AUG"], ["New", "MOON"]] as const) {
    await lanePill(home.page).getByRole("radio", { name }).click();
    await eventually(async () => (await checkedLane(home.page)) === name, `${name} checked`);
    await home.row(symbol).waitFor();
  }
});

async function above(home: Home, a: string, b: string) {
  const first = await home.row(a).boundingBox();
  const second = await home.row(b).boundingBox();
  return first !== null && second !== null && first.y < second.y;
}

for (const frame of FRAMES) {
  test(`${frame}: one coin moves between New and Bonding without a duplicate`, async (t) => {
    const home = await openHome(t, { frame, reducedMotion: true, autoTicker: false });
    const { page } = home;
    await home.row("MOON").waitFor();
    await home.live({ scope: "home:new" });
    const key = await home.row("MOON").evaluate((el) => el.closest<HTMLElement>("[data-list-row]")!.dataset.listRow);
    const lanes = () => page.locator(`[data-${frame}-home] [data-list-row="${key}"][data-list-lane]:not([inert])`)
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-list-lane")));
    assert.deepEqual(await lanes(), ["new"]);
    // Near the top so it is in the first nine visible desktop rows.
    await stub.tick({ symbol: "MOON", capPct: 0, progress: 99.5 });
    await eventually(async () => (await lanes()).join() === "graduating", "only in Bonding after the buy");
    if (frame === "phone") {
      await lanePill(page).getByRole("radio", { name: "Bonding" }).click();
      await home.row("MOON").waitFor();
      await home.live({ scope: "home:graduating" });
    }
    await stub.tick({ symbol: "MOON", capPct: 0, progress: 49.99 });
    await eventually(async () => (await lanes()).join() === "new", "only in New after the sell");
    if (frame === "phone") await lanePill(page).getByRole("radio", { name: "New" }).click();
    await home.row("MOON").waitFor();
  });

  test(`${frame}: New ranks by live progress, then by launch time`, async (t) => {
    const home = await openHome(t, { frame, reducedMotion: true, autoTicker: false });
    await home.live({ scope: "home:new" });
    // Home's page is kept for 30 seconds, so it can still hold the figures the run before left: start from newer ones.
    await stub.tick({ symbol: "RAD", capPct: 0, progress: 32 });
    await stub.tick({ symbol: "MOON", capPct: 0, progress: 24 });
    await eventually(() => above(home, "RAD", "MOON"), "older RAD at 32% leads MOON at 24%");
    await stub.tick({ symbol: "MOON", capPct: 0, progress: 32 });
    if (frame === "phone") await showNewOrder(home.page);
    await eventually(() => above(home, "MOON", "RAD"), "newer MOON wins a tie");
    await stub.tick({ symbol: "RAD", capPct: 0, progress: 48 });
    if (frame === "phone") await showNewOrder(home.page);
    await eventually(() => above(home, "RAD", "MOON"), "older RAD at 48% leads again");
  });

  test(`${frame}: Bonding re-ranks as curve progress falls and rises`, async (t) => {
    const home = await openHome(t, { frame, reducedMotion: true });
    await showRow(home.page, frame, "SNOW");
    await home.row("SNOW").waitFor();
    await home.row("STONE").waitFor();
    await home.live({ scope: "home:graduating" });
    assert.ok(await above(home, "SNOW", "STONE"));
    await stub.tick({ symbol: "SNOW", capPct: 0, progress: 90 });
    if (frame === "phone") await showNewOrder(home.page);
    await eventually(() => above(home, "STONE", "SNOW"), "Snowball falls below Stone Cut after a sell");
    await stub.tick({ symbol: "SNOW", capPct: 0, progress: 99 });
    if (frame === "phone") await showNewOrder(home.page);
    await eventually(() => above(home, "SNOW", "STONE"), "Snowball moves back above Stone Cut after a buy");
  });
}

async function checkLiveMoon(home: Awaited<ReturnType<typeof openHome>>) {
  const update = await stub.tick({ symbol: "MOON", capPct: 20, marketOnly: true });
  await eventually(async () => {
    const cap = marketCap(await rowText(home.row("MOON")));
    return cap !== undefined && Math.abs(cap - update.cap) / update.cap < 0.006;
  }, "the visible Moon market cap ticks after a view switch");
}

test("phone: grid and list switch the Launches view", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.live({ scope: "home:new" });
  await home.row("MOON").waitFor();
  await home.page.getByRole("radio", { name: "Show as grid" }).click();
  await home.page.locator(".lg-cw").first().waitFor();
  await home.row("MOON").waitFor();
  await checkLiveMoon(home);
  await home.page.getByRole("radio", { name: "Show as list" }).click();
  await home.page.locator(".m-qbw").first().waitFor();
  assert.equal(await home.page.locator(".lg-cw").filter({ visible: true }).count(), 0);
  await checkLiveMoon(home);
});

test("phone: the filter sheet narrows New by launch time, and Trending's Movers lists the biggest rises", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  const page = home.page;
  await home.row("PICO").waitFor();
  await page.getByRole("button", { name: "New filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" }).filter({ visible: true });
  const filteredRead = page.waitForResponse((response) =>
    new URL(response.url()).searchParams.get("new_age_minutes") === "5" && response.ok());
  await sheet.getByRole("radiogroup", { name: "Launched within" }).getByRole("radio", { name: "5m", exact: true }).click();
  await sheet.getByRole("button", { name: "Apply" }).click();
  await filteredRead;
  await sheet.waitFor({ state: "hidden" });
  await eventually(async () => (await home.row("PICO").count()) === 0, "PICO (6m old) filtered out");
  await home.row("MOON").waitFor();

  // Movers orders the read by each coin's move, best first, in the browser.
  await page.getByRole("tab", { name: "Trending" }).click();
  await page.getByRole("radiogroup", { name: "List" }).getByRole("radio", { name: "Movers" }).click();
  const moves = async () => {
    const rows = await page.locator(".m-qbw").filter({ visible: true }).all();
    const labels = await Promise.all(rows.map(rowText));
    // A coin on its curve says its move in words, "up 4.2% in 24 hours".
    return labels.map((label) => {
      const move = /(up |down |\+|-|−)(\d[\d.,]*)%/.exec(label);
      return move ? Number(move[2]!.replaceAll(",", "")) * (/up |\+/.test(move[1]!) ? 1 : -1) : -Infinity;
    });
  };
  await eventually(async () => {
    const list = await moves();
    return list.length > 1 && list.every((move, i) => i === 0 || move <= list[i - 1]!);
  }, async () => `Trending rows by move, best first; moves ${JSON.stringify(await moves())}`);
});

test("phone: the profile menu's quick-buy amount sets the one-tap pill", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.row("MOON").waitFor();
  await home.page.getByRole("button", { name: "Your profile" }).click();
  await home.page.getByRole("menuitem", { name: "Quick Buy Settings" }).click();
  const sheet = home.page.getByRole("dialog", { name: "Quick Buy Settings" });
  await sheet.getByRole("textbox", { name: "Amount" }).fill("3");
  await sheet.getByRole("button", { name: "Done" }).click();
  await sheet.waitFor({ state: "hidden" });
  await eventually(async () => /3 SUI/.test((await home.buyButton("MOON").getAttribute("aria-label")) ?? ""), "a 3 SUI pill");
});

test("desktop: list and grid switch the view", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.live({ scope: "home:new" });
  await home.row("MOON").waitFor();
  const view = home.page.getByRole("radiogroup", { name: "View" });
  await view.getByRole("radio", { name: "Grid" }).click();
  await view.getByRole("radio", { name: "Grid", checked: true }).waitFor();
  await home.row("MOON").waitFor();
  await checkLiveMoon(home);
  await view.getByRole("radio", { name: "List" }).click();
  await view.getByRole("radio", { name: "List", checked: true }).waitFor();
  await checkLiveMoon(home);
});

test("desktop: Launches shows loading, renders the API result and resets with aligned padding", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  const page = home.page;
  await home.row("PICO").waitFor();
  await page.getByRole("button", { name: "Filters for New" }).click();
  const pop = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Filters" }) }).filter({ visible: true });
  const isFiltered = (url: URL) => url.pathname === "/api/app/home" && url.searchParams.get("new_age_minutes") === "5";
  const gate = Promise.withResolvers<void>();
  await page.route(isFiltered, async (route) => {
    await gate.promise;
    await route.fallback();
  });
  t.after(() => gate.resolve());
  const rendered = page.waitForResponse((response) => response.ok() && isFiltered(new URL(response.url())));
  await pop.getByRole("group", { name: "Launched within" }).getByRole("button", { name: "5m", exact: true }).click();
  const reset = pop.getByRole("button", { name: "Reset" });
  await reset.hover();
  const titleBox = await pop.getByRole("heading", { name: "Filters" }).boundingBox();
  const resetBox = await reset.boundingBox();
  assert.ok(titleBox && resetBox && Math.abs(titleBox.x - resetBox.x) < 1, "Reset's hover area begins at the content inset");
  await page.getByLabel("Loading New", { exact: true }).waitFor();
  assert.equal(await home.row("SNOW").count(), 1, "a different lane stays present during the request");
  gate.resolve();
  await rendered;
  await home.row("MOON").waitFor();
  assert.equal(await home.row("PICO").count(), 0, "PICO (6m old) filtered out of New");
  await reset.click();
  await home.row("PICO").waitFor();
  assert.equal(await reset.getAttribute("aria-disabled"), "true");
  await page.keyboard.press("Escape");
});

for (const frame of FRAMES) {
  test(`${frame}: New keeps its coins when the filter API rejects a request`, async (t) => {
    const home = await openHome(t, { frame });
    const page = home.page;
    if (frame === "phone") await page.setViewportSize({ width: 320, height: 640 });
    await page.clock.install();
    await home.row("PICO").waitFor();
    let rejectFilter = true;
    const retryGate = Promise.withResolvers<void>();
    t.after(() => retryGate.resolve());
    const isFiltered = (url: URL) => url.pathname === "/api/app/home" && url.searchParams.get("new_age_minutes") === "5";
    await page.route(isFiltered, async (route) => {
      if (rejectFilter) {
        await route.fulfill({ status: 400, json: { error: { code: "invalid_parameter", message: "Invalid query parameter" } } });
        return;
      }
      await retryGate.promise;
      await route.fallback();
    });

    const rejected = page.waitForResponse((response) => response.status() === 400 && isFiltered(new URL(response.url())));
    if (frame === "phone") {
      await page.getByRole("button", { name: "New filters" }).click();
      const sheet = page.getByRole("dialog", { name: "Filters" }).filter({ visible: true });
      await sheet.getByRole("radiogroup", { name: "Launched within" }).getByRole("radio", { name: "5m", exact: true }).click();
      await sheet.getByRole("button", { name: "Apply" }).click();
      await sheet.waitFor({ state: "hidden" });
    } else {
      await page.getByRole("button", { name: "Filters for New" }).click();
      const pop = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Filters" }) }).filter({ visible: true });
      await pop.getByRole("group", { name: "Launched within" }).getByRole("button", { name: "5m", exact: true }).click();
      await page.keyboard.press("Escape");
    }
    await rejected;
    const notice = page.locator('button[aria-description*="Filters failed. Showing all."]');
    await notice.waitFor({ timeout: 5000 });
    assert.equal(await page.getByText("Filters failed. Showing all.", { exact: true }).count(), 0);
    await home.row("PICO").waitFor();
    if (frame === "desktop") {
      await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Grid" }).click();
      await notice.waitFor();
      await home.row("PICO").waitFor();
    }

    rejectFilter = false;
    const retried = page.waitForResponse((response) => response.ok() && isFiltered(new URL(response.url())));
    await page.getByRole("button", { name: "Retry New filters", exact: true }).click();
    await page.getByRole("button", { name: "Retry New filters (loading)", exact: true }).waitFor();
    await home.row("PICO").waitFor();
    retryGate.resolve();
    await retried;
    await notice.waitFor({ state: "hidden" });
    await home.row("MOON").waitFor();
    assert.equal(await home.row("PICO").count(), 0, "a successful retry shows only server-filtered coins");

    rejectFilter = true;
    const rejectedRefresh = page.waitForResponse((response) => response.status() === 400 && isFiltered(new URL(response.url())));
    await page.clock.fastForward(30_001);
    await rejectedRefresh;
    const stale = page.locator('button[aria-description*="Showing older filter results"]');
    await stale.waitFor();
    await home.row("MOON").waitFor();
    assert.equal(await home.row("PICO").count(), 0, "a refresh failure keeps the last filtered result");
    rejectFilter = false;
    const fresh = page.waitForResponse((response) => response.ok() && isFiltered(new URL(response.url())));
    await page.getByRole("button", { name: "Retry New filters", exact: true }).click();
    await fresh;
    await stale.waitFor({ state: "hidden" });
  });
}

test("desktop: the ⚡ Preset amount sets the one-tap pill", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const page = home.page;
  const pop = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Quick Buy Settings", exact: true }) });
  const custom = pop.getByRole("textbox", { name: "Custom buy amount in SUI" });
  await home.row("MOON").waitFor();
  await page.locator('[data-header-balance="ready"]').waitFor({ timeout: 30_000 });
  await openQuickBuySettings(page);
  assert.deepEqual(await pop.locator(".k-actions").getByRole("button").allTextContents(), ["Done"]);
  await pop.getByRole("radio", { name: "50% of your SUI, 70.05 SUI", exact: true }).click();
  await pop.waitFor({ state: "hidden" });
  await eventually(async () => (await home.row("MOON").locator(".k-qbuy").textContent()) === "Buy 70.05", "the action shows 70.05");
  await eventually(async () => /70\.05 SUI/.test((await home.buyButton("MOON").getAttribute("aria-label")) ?? ""), "a 70.05 SUI pill");

  await openQuickBuySettings(page);
  // One comma before three digits is 1000 to one trader and 1.000 to another: it stays out, and the page says why.
  await custom.fill("1,000");
  await page.locator("[data-sonner-toast]").getByText("1,000 can be read two ways").waitFor();
  assert.equal(await custom.inputValue(), "");
  await custom.fill("1000");
  assert.equal(await custom.inputValue(), "1000");
  await custom.press("Enter");
  await pop.waitFor({ state: "hidden" });
  await eventually(async () => (await home.row("MOON").locator(".k-qbuy").textContent()) === "Buy 1K", "the action shows 1K");

  await openQuickBuySettings(page);
  await custom.pressSequentially("2,5");
  await pop.getByRole("button", { name: "Done", exact: true }).click();
  await pop.waitFor({ state: "hidden" });
  await eventually(async () => (await home.row("MOON").locator(".k-qbuy").textContent()) === "Buy 2.5", "the action shows 2.5");

  await openQuickBuySettings(page);
  await custom.fill("1000000000");
  await pop.getByRole("button", { name: "Done", exact: true }).click();
  const error = pop.getByRole("alert");
  await error.getByText("Code: invalid_preset_amount.", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await custom.getAttribute("aria-invalid"), "true");
  assert.equal(await custom.getAttribute("aria-describedby"), await error.getAttribute("id"));
  assert.equal(await custom.inputValue(), "1000000000");
  assert.equal(await home.row("MOON").locator(".k-qbuy").textContent(), "Buy 2.5");

  await custom.fill("");
  await custom.pressSequentially("1.2.3");
  assert.equal(await custom.inputValue(), "1.2.3");
  await error.waitFor({ state: "hidden" });
  await custom.press("Enter");
  await error.getByText("Code: invalid_preset_amount.", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await home.row("MOON").locator(".k-qbuy").textContent(), "Buy 2.5");

  await custom.fill("1,234.50");
  await custom.press("Enter");
  await pop.waitFor({ state: "hidden" });
  await eventually(async () => (await home.row("MOON").locator(".k-qbuy").textContent()) === "Buy 1.23K", "the action shows 1.23K");
});

test("desktop: copy puts the coin's full type on the clipboard", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  await home.row("MOON").hover();
  const copy = home.page.getByRole("button", { name: "Copy Paper Moon address" });
  await alive(copy);
  await copy.click();
  await eventually(async () => (await home.readClipboard()) === COINS.MOON!.coinType, async () => `the clipboard holds MOON's type (has "${await home.readClipboard()}")`);
});

test("desktop: the keys Q W E, G, /, ?, L, S, P, U and M work", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const page = home.page;
  await home.row("MOON").waitFor();
  await waitForDesktopToolbar(page);
  await page.locator('[data-header-balance="ready"]').waitFor();
  const press = (key: string) => page.locator("body").press(key);

  for (const [key, name] of [["w", "Trending"], ["e", "Theses"], ["q", "Launches"]] as const) {
    await press(key);
    await eventually(async () => (await selectedTab(page)) === name, `${key.toUpperCase()} opens ${name}`);
  }

  await press("g");
  await page.getByRole("radio", { name: "Grid", checked: true }).waitFor();
  await press("g");
  await page.getByRole("radio", { name: "List", checked: true }).waitFor();

  await press("/");
  await eventually(() => page.evaluate(() => document.activeElement?.getAttribute("role") === "combobox"), "/ focuses Search");
  await page.keyboard.press("Escape");
  await page.locator("body").click({ position: { x: 5, y: 890 } });

  await press("?");
  const keys = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Hotkeys", exact: true }) });
  await keys.waitFor();
  await page.keyboard.press("Escape");
  await keys.waitFor({ state: "hidden" });

  const sound = page.getByRole("button", { name: "Sound", exact: true });
  await press("m");
  await sound.and(page.locator('[aria-pressed="true"]')).waitFor();
  await press("m");
  await sound.and(page.locator('[aria-pressed="false"]')).waitFor();

  await press("s");
  const swap = page.getByRole("dialog").filter({ hasText: /swap/i }).first();
  await swap.waitFor();
  await page.keyboard.press("Escape");
  // Home's keys stay quiet while a modal is up, so P waits for Swap to finish closing.
  await swap.waitFor({ state: "detached" });
  await eventually(() => page.evaluate(() => !document.querySelector('dialog[open], [aria-modal="true"]')), "no modal over Home");

  await press("p");
  const portfolio = page.getByRole("dialog", { name: "Portfolio" });
  await portfolio.waitFor();
  // The key that opened the drawer closes it, and focus lands back on the balance.
  await page.keyboard.press("p");
  await portfolio.waitFor({ state: "hidden" });
  await eventually(() => page.evaluate(() => document.activeElement?.getAttribute("data-header-balance") === "ready"), "focus back on the balance pill");
  await press("p");
  await portfolio.waitFor();
  await page.keyboard.press("Escape");
  await portfolio.waitFor({ state: "hidden" });
  await press("u");
  await openQuickBuySettings(page);
  await page.getByRole("radio", { name: /^USDC, balance/, checked: true }).waitFor();
  // U also works inside the open Preset, where its chip shows (focus starts in the Custom field).
  await page.keyboard.press("u");
  await page.getByRole("radio", { name: /^SUI, balance/, checked: true }).waitFor();
  await page.keyboard.press("Escape");

  await press("l");
  await page.waitForURL((url) => url.pathname.startsWith("/launch"));
});

test("the dev catalog renders leaderboard loaders, trades, owner cards and fireworks", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "about:blank", reducedMotion: true });
  for (const [id, selector] of [
    ["podium", '[data-place="1"]'],
    ["trades", "text=No wins"],
    ["card-owner", "text=Download"],
    ["celebration", "canvas"],
  ] as const) {
    const response = await page.goto(`/dev/ui/frame/leaderboard-${id}`, { timeout: 90_000 });
    assert.equal(response?.status(), 200, id);
    await page.locator(`[data-example="leaderboard-${id}"]`).locator(selector).first().waitFor();
  }
});

test("desktop: an empty Following stage fits beside one coin without a reset button", async t => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await page.route("**/api/social/me/home/following*", async route => {
    const data = route.request().postDataJSON();
    if (data.mode !== "coins") return route.fallback();
    const response = await fetch(new URL("/api/social/me/home/following", STUB_URL), {
      method: "POST", headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}`, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    const body = await response.json();
    return route.fulfill({ json: { ...body, coins: body.coins.slice(0, 1), total: 1 } });
  });
  await waitForDesktopToolbar(page);
  await home.row("PICO").waitFor();
  await page.getByRole("group", { name: "Filter launches" }).getByRole("button", { name: "Following" }).click();
  const empty = page.getByText("No recent launches", { exact: true });
  await empty.first().waitFor();
  assert.equal(await empty.count(), 2);
  assert.equal(await page.getByRole("button", { name: "Show all launches" }).count(), 0);
  const coin = await home.row("MOON").boundingBox();
  const message = await page.getByRole("status").filter({ hasText: "No recent launches" }).first().boundingBox();
  assert.ok(message && coin && message.height <= coin.height);
});
