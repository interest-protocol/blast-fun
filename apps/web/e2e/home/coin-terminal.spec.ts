import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator, Page } from "playwright-core";

import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { candleBucketStart } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { FIXTURE_ALPHA_THESES } from "../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { launchIdOf } from "../stub/board.ts";
import { launchThesesAnswer } from "../stub/coin-page.ts";
import { wireProvenance } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { COINS, openHome, stub } from "../lib/home.ts";
import { topGap } from "../lib/plot.ts";

const path = "/coin/" + encodeURIComponent(COINS.AUG!.coinType);
/** A press before the page answers is lost, so wait for the chart it draws once it does. */
const drawn = (page: Page) => page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });

test("phone coin page starts with the coin: Blast's bottom bar stays, with Buy and Sell in a row above it", async t => {
  const { page } = await openHome(t, { frame: "phone", path, reducedMotion: true });
  await page.locator("[data-coin-trade-dock] > button").nth(1).waitFor({ timeout: 30_000 });
  assert.equal(await page.locator("[data-shell-topbar]").isVisible(), false);
  assert.equal(await page.getByRole("navigation", { name: "Recent coins" }).count(), 0, "a phone keeps no row for them");
  const back = await page.locator("[data-coin-back]:visible").first().boundingBox();
  const heading = await page.locator("[data-coin-identity] h1").boundingBox();
  assert.ok(back && heading && back.y <= heading.y + 1 && back.x + back.width <= heading.x && back.height >= 44);
  const dock = await page.locator("[data-coin-trade-dock]").boundingBox();
  const bar = await page.locator("[data-shell-tabbar]").boundingBox();
  assert.ok(dock && bar && dock.y + dock.height <= bar.y + 1, "the dock clears the bottom bar");
  const small = page.locator("[data-coin-bar]");
  assert.equal(await small.evaluate((e: HTMLElement) => e.inert), true, "the small header waits for the first row to leave");
  await page.evaluate(() => scrollTo(0, 600));
  await page.locator('[data-coin-bar="shown"]').waitFor();
  assert.equal(await small.evaluate((e: HTMLElement) => e.inert), false);
  assert.equal(Math.round((await small.boundingBox())!.y), 0);
});

test("hovering each trader icon explains its direction without toggling the overlay", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  await page.getByRole("button", { name: /^Overlays/ }).first().click();
  const smart = page.getByRole("switch", { name: "Smart Money" });
  const checked = await smart.getAttribute("aria-checked");
  const pair = page.locator("label").filter({ hasText: "Smart Money" });
  for (const side of ["buy", "sell"]) {
    await pair.locator(`[data-side="${side}"]`).hover();
    await page.getByText("Smart Money " + side, { exact: true }).waitFor();
    assert.equal(await smart.getAttribute("aria-checked"), checked);
  }
});

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " a launch's coin takes a thesis in the box every coin has, over the older ones", async t => {
    const { page } = await openHome(t, { frame, path, signedIn: true, reducedMotion: true });
    const launchId = launchIdOf(COINS.AUG!.n);
    const older = FIXTURE_ALPHA_THESES.theses.map(post => ({ ...post, launchId }));
    const mine = "Watching liquidity and returning buyers after graduation.";
    const answer = (url: string, body: unknown) => page.route(({ pathname }) => pathname === url, route => route.fulfill({ json: body }));
    await answer("/api/launchpad/theses", launchThesesAnswer(launchId, older));
    await page.reload({ waitUntil: "load" });
    await drawn(page);
    await page.getByRole("tab", { name: /^Theses/ }).click();
    const form = page.getByRole("form", { name: "Post a thesis" });
    const field = form.getByRole("textbox", { name: "Your thesis" });
    await field.waitFor();
    const earlier = page.getByRole("list", { name: "Earlier theses" }).getByRole("article");
    await earlier.first().waitFor();
    assert.equal(await earlier.count(), older.length);
    const box = await form.boundingBox();
    // Short enough for one line on a phone: a second line would grow the box, refused or not.
    await field.fill("https://example.org");
    assert.ok(await form.getByRole("button", { name: "No links" }).isDisabled());
    assert.deepEqual(await form.boundingBox(), box, "a refusal moves nothing");
    await field.fill(mine);
    await field.press("Enter");
    const written = page.getByRole("list", { name: "Theses", exact: true }).getByRole("article").first();
    await written.getByText(mine).waitFor();
    assert.match(await written.innerText(), /still holds/i);
    await page.getByText(/^Your next thesis opens at/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  });
}

async function prepareCoinRefresh(t: TestContext, page: Page, frame: string, pool: boolean, trade: string) {
  // The stub has no position in a pool coin. Stand in for the same card on both
  // visits so the fallback for a closed position cannot expire mid-test.
  const slot = frame === "phone" ? '[aria-label="Price chart"]' : "#coin-trade";
  const showCard = async () => {
    const hosts = page.locator(slot + " [data-coin-slot]:not([data-phone-preview])");
    await hosts.first().waitFor({ state: "attached" });
    await hosts.evaluateAll(slots => {
      for (const host of slots) {
        const card = document.createElement("section");
        card.dataset.coinSurface = "";
        card.style.height = "87.125px";
        host.append(card);
      }
    });
  };
  if (pool) {
    await page.locator(trade + " > button").first().waitFor({ timeout: 30_000 });
    await showCard();
  }
  // Paint the phone risk skeleton even if the market response would arrive in one frame.
  const market = Promise.withResolvers<void>();
  t.after(() => market.resolve());
  if (!pool && frame === "phone") {
    await page.route("**/social/home/coins?*", async route => {
      await market.promise;
      await route.continue();
    });
  }
  // Hold the bundle so even a fast runner paints the streamed layout before React takes over.
  const scripts = Promise.withResolvers<void>();
  t.after(() => scripts.resolve());
  await page.route("**/_next/static/**/*.js*", async route => {
    await scripts.promise;
    await route.continue();
  });

  const resume = async () => {
    scripts.resolve();
    if (!pool && frame === "phone") {
      const loading = page.locator('[aria-label="Loading checks"]:visible').first();
      await loading.waitFor({ timeout: 30_000 });
      await loading.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      market.resolve();
      await loading.waitFor({ state: "hidden", timeout: 30_000 });
    }
    await page.locator(trade + " > button").first().waitFor({ timeout: 30_000 });
    if (pool) await showCard();
  };
  return { slot, resume };
}

const poolType = listedType("MEOW");
const poolPath = "/coin/" + encodeURIComponent(poolType);

test("phone daily move stands under the market cap, clear of the price", async t => {
  const { page } = await openHome(t, { frame: "phone", path: poolPath, reducedMotion: true });
  await page.route("**/social/home/coins?*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("presale") !== poolType) return route.fallback();
    url.searchParams.set("presale", COINS.AUG!.coinType);
    const response = await route.fetch({ url: url.href });
    const data = await response.json();
    await route.fulfill({ json: { ...data, coins: [{ ...data.coins[0], coin_type: poolType, change_24h_bps: 500 }] } });
  });
  await page.reload({ waitUntil: "commit", timeout: 30_000 });
  const move = page.locator("[data-cap-price] [data-direction]");
  await move.waitFor({ timeout: 30_000 });
  const figure = await page.locator("[data-coin-chart-header] [data-cap-label] ~ strong, [data-coin-chart-header] [data-cap-label]").last().boundingBox();
  const unit = await page.locator("[data-cap-price] strong").boundingBox();
  const change = await move.boundingBox();
  assert.ok(figure && unit && change, "the market cap, its price and the move are drawn");
  assert.ok(change.y >= figure.y + figure.height - 1 && change.x === figure.x, "the move stands under the market cap");
  assert.ok(Math.max(figure.x + figure.width, change.x + change.width) <= unit.x, "both clear the price beside them");
});

// On a slow machine the links of a listed coin went 60px to the left once Home's answer had no launch time for it, and the box
// of the header's buttons grew by 52px with a phone's service warning.
for (const frame of ["phone", "desktop"] as const) {
  test(frame + " a listed coin's header controls stay in place while late answers come", async t => {
    const { page } = await openHome(t, { frame, path: "about:blank", reducedMotion: true });
    const home = Promise.withResolvers<void>();
    const health = Promise.withResolvers<void>();
    t.after(() => { home.resolve(); health.resolve(); });
    await page.route("**/social/home/coins?*", async route => { await home.promise; await route.continue(); });
    await page.route("**/api/social/health", async route => { await health.promise; await route.fulfill({ status: 503, json: {} }); });
    await page.goto(poolPath, { timeout: 60_000 });
    const header = page.locator("[data-coin-chart-header]");
    const places = () => Promise.all([header.getByRole("link", { name: /^Explorer/ }), header.getByRole("button", { name: /^Copy link/ }), header.locator("[data-coin-actions]")].map((one) => one.boundingBox()));
    await header.locator("[data-coin-actions]").waitFor({ timeout: 30_000 });
    const before = await places();
    assert.ok(before.every(Boolean));
    home.resolve();
    await header.locator("[data-chip=age]").getByText("Launch time not known").waitFor({ state: "attached", timeout: 30_000 });
    assert.deepEqual(await places(), before, "the links after an age nobody knows");
    health.resolve();
    if (frame === "phone") await header.getByRole("button", { name: /^Service status/ }).waitFor({ timeout: 30_000 });
    assert.deepEqual(await places(), before, "the buttons beside a service warning");
    if (frame === "desktop") return;
    // The smallest phone has the ticker alone, beside the warning and two marks.
    await page.setViewportSize({ width: 320, height: 640 });
    const ticker = await header.locator("[data-page-head] .ticker:visible").first().evaluate((node) => [node.scrollWidth > node.clientWidth, getComputedStyle(node).textOverflow]);
    assert.deepEqual(ticker, [true, "ellipsis"], "a ticker without room ends in dots");
  });
}

/** Home lists no such coin, so nothing counts its trades: once that is known, a desktop still has the place it opened with. */
async function blockHeld(page: Page, listedDesktop: boolean) {
  if (listedDesktop) await page.locator("[data-coin-flow]:visible").filter({ hasText: /Bought\s*\u2014/ }).waitFor({ timeout: 30_000 });
}

for (const [frame, coinPath] of [["phone", path], ["tablet", path], ["desktop", path], ["phone", poolPath], ["desktop", poolPath]] as const) {
  const pool = coinPath === poolPath;
  test((pool ? "pool " : "") + frame + " hard refresh keeps the plot and both trade targets still through hydration", async t => {
    const { page } = await openHome(t, {
      frame: frame === "tablet" ? "desktop" : frame, path: coinPath, reducedMotion: true,
    });
    if (frame === "tablet") await page.setViewportSize({ width: 820, height: 1024 });
    if (pool) {
      // As after a coin page that had the buys and sells: their place is over the ticket from the first paint.
      await page.addInitScript(() => localStorage.setItem("blast.coinFlow", "true"));
      // The stub serves launch pools only. Give the indexed coin a completed trade.
      await page.route("**/market/pools/**/candles?*", route => {
        const now = Date.now();
        const interval = new URL(route.request().url()).searchParams.get("interval") as Parameters<typeof candleBucketStart>[0];
        return route.fulfill({ json: {
          provenance: { ...wireProvenance(now, 0), network: "mainnet" }, interval, migration: null,
          candles: [{
            bucket_start: candleBucketStart(interval, now), interval, open: "1", high: "1", low: "1", close: "1",
            volume_quote: "1000000000", volume_meme: "1000000000", volume_usd: null, buys: 1, sells: 0, trades: 1,
          }],
        } });
      });
    }
    const docked = frame !== "desktop";
    const trade = docked ? "[data-coin-trade-dock]" : '[aria-label="Trade direction"]';
    const plot = "[data-chart-skeleton], [data-kline-chart]";
    const box = async (selector: string) => {
      // The server can replace the fallback between a visibility check and a separate measurement.
      const bounds = await page.waitForFunction(query => {
        for (const element of document.querySelectorAll(query)) {
          const { x, y, width, height } = element.getBoundingClientRect();
          if (width && height && getComputedStyle(element).visibility === "visible") return { x, y, width, height };
        }
        return null;
      }, selector, { timeout: 30_000 });
      const rect = await bounds.jsonValue();
      assert.ok(rect, selector);
      return rect;
    };
    const targets = () => Promise.all([box(trade + " > button:nth-last-of-type(2)"), box(trade + " > button:last-of-type")]);
    const { slot, resume } = await prepareCoinRefresh(t, page, frame, pool, trade);
    await page.reload({ waitUntil: "commit", timeout: 30_000 });
    const before = await box(plot);
    if (frame === "phone") {
      const identity = await box("[data-coin-chart-header] h1");
      const quote = await box("[data-coin-chart-header] [data-cap-label]");
      assert.ok(quote.y >= identity.y + identity.height - 1, "the quote starts below the coin's name");
    }
    if (pool) {
      assert.equal((await box(slot + ' [data-coin-slot="position"] > span')).height, 87.125);
    }
    const preview = docked ? "[data-trade-placeholder]" : '#coin-trade [aria-label="Loading trading"]';
    const placeholders = docked
      ? [await box(preview + " > span:nth-last-child(2)"), await box(preview + " > span:last-child")]
      : [await box(preview + " > span:first-child"), await box(preview + " > span:nth-child(2)")];
    // A missing returns row can move the overview for one frame and then put it right back.
    const overview = await page.getByRole("region", { name: "Market overview" }).evaluateHandle((element, watchCells) => {
      const bounds = (region: Element) => {
        const cells = watchCells ? region.querySelectorAll("[data-market-fact]") : [];
        // Hydrating a shorter phone label must not push the other tabs sideways.
        const tabs = document.querySelectorAll('[role="tablist"][aria-label="Trading activity"] [role="tab"]');
        return [region, ...cells, ...tabs].map(node => node.getBoundingClientRect());
      };
      const start = bounds(element);
      let movement = 0;
      let frame: number;
      const sample = () => {
        const region = document.querySelector('[aria-label="Market overview"]');
        const current = region ? bounds(region) : [];
        if (current.length !== start.length) movement = Infinity;
        else current.forEach((rect, index) => {
          // A phone's tabs are first drawn in the row the dock keeps for them, and stay where they were drawn.
          if (!start[index]!.width) start[index] = rect;
          const prior = start[index]!;
          movement = Math.max(movement, Math.abs(rect.x - prior.x), Math.abs(rect.y - prior.y), Math.abs(rect.height - prior.height));
        });
        frame = requestAnimationFrame(sample);
      };
      sample();
      return () => { cancelAnimationFrame(frame); return movement; };
    }, pool);
    await resume();
    const early = await targets();
    await page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });
    if (docked) await page.locator('[data-check-verdict="pending"]').waitFor({ state: "hidden", timeout: 30_000 });
    assert.deepEqual(early, placeholders, "both trade targets replace their placeholders in place");
    assert.deepEqual(await targets(), early, "risk and wallet reads keep both targets in place");
    await blockHeld(page, pool && !docked);
    assert.deepEqual(await targets(), early, "the block over the ticket keeps both targets in place");
    const settled = await box(plot);
    const movement = await overview.evaluate(stop => stop());
    assert.ok(movement <= 1, `market overview or activity tabs moved by ${movement}px during refresh`);
    if (pool && frame === "phone") {
      const tabs = await box("[data-coin-table-tabs]");
      assert.equal(Math.round(tabs.y - before.y - before.height), 44, "only the candle sizes stand between the plot and the dock with its tabs: a warning is over the plot");
    }
    if (frame === "tablet") {
      const feed = page.locator("[data-plot-status]").first();
      const bounds = await feed.boundingBox();
      assert.ok(bounds && bounds.height >= 24, "reserve a line even when prices are current");
    }
    for (const field of ["x", "y", "width", "height"] as const) {
      assert.ok(Math.abs(before[field] - settled[field]) <= 1, `plot ${field} changed from ${before[field]} to ${settled[field]}`);
    }
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " candle values stay above the candles while inspecting and switching chart styles", async t => {
    const { page } = await openHome(t, { frame, path: "/", reducedMotion: true,
      storage: { "blast.coin-chart.style": "line" },
    });
    if (frame === "phone") await page.setViewportSize({ width: 320, height: 658 });
    await stub.busyChart("AUG");
    await page.goto(path + "?range=live&interval=1s", { waitUntil: "load", timeout: 60_000 });
    const plot = page.locator("[data-kline-plot][data-timing-state=settled]").first();
    await plot.waitFor();
    const row = page.locator("[data-latest-bar], [data-kline-readout], [data-last-known]").first();
    const check = async () => {
      await row.waitFor();
      const bounds = await row.evaluate(element => ({
        bottom: element.getBoundingClientRect().bottom,
        fits: element.scrollWidth <= element.clientWidth,
        labels: [...element.querySelectorAll("abbr")].map(label => label.title),
      }));
      assert.deepEqual(bounds.labels, ["Open", "High", "Low", "Close", "Volume"]);
      const { y } = (await plot.boundingBox())!;
      assert.ok(bounds.fits, "no value is cut");
      // On a phone they stand over the plot's own top gap, which the price scale keeps free of candles.
      const room = frame === "phone" ? await topGap(plot) : 0;
      assert.ok(bounds.bottom <= y + room + 1, `the values end at ${bounds.bottom}, the candles begin at ${y + room}`);
    };
    await check();
    const smoothed = row.locator("[data-heikin-ashi]");
    await smoothed.waitFor();
    const chooseStyle = async (label: string) => {
      await page.locator('[aria-label^="Chart style:"]').first().click();
      await page.getByText(label, { exact: true }).last().click();
    };
    await chooseStyle("Candles");
    await smoothed.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => localStorage.getItem("blast.coin-chart.style")), "line", "Live leaves history alone");
    await page.reload();
    await plot.waitFor();
    await check();
    assert.equal(await smoothed.count(), 0, "Live remembers regular candles");
    await chooseStyle("Heikin Ashi");
    await smoothed.waitFor();
    await plot.focus();
    await page.keyboard.press("Home");
    await page.locator("[data-kline-readout]").first().waitFor();
    await check();
    const before = await plot.boundingBox();
    await page.keyboard.press("End");
    await check();
    assert.deepEqual(await plot.boundingBox(), before, "inspecting other values keeps the canvas still");
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " coin chart and bounded activity retain their positions", async t => {
    const { page } = await openHome(t, { frame, path });
    const activity = page.getByRole("region", { name: "Trading activity" });
    const trades = activity.getByRole("tab", { name: /^Trades/ });
    const panel = activity.locator('[data-activity-panel="trades"]');
    const rows = panel.locator('[aria-label="Recent trades"] > li');
    // On a phone the tabs stand over Buy and Sell with none open.
    if (frame === "phone") {
      await drawn(page);
      await trades.click();
    }
    await activity.getByRole("tab", { name: "Trades", selected: true }).waitFor();
    assert.deepEqual((await activity.getByRole("tab").allInnerTexts()).map(name => name.replace(/[\s\d,.KM]+$/, "")), ["Trades", "Top traders", "Holders", "Theses", "Vestings", "Dev", "You"]);
    assert.equal(await activity.locator('[data-activity-panel="holders"] li').count(), 0, "holders wait for the first visit");
    await olderTrade(panel, rows.nth(24));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    const chart = page.locator('[class*="marketChart"]').first();
    assert.equal(await chart.evaluate(e => getComputedStyle(e, "::before").backgroundImage), "none");
    if (frame === "phone") {
      assert.equal(await activity.evaluate(e => getComputedStyle(e).backgroundImage), "none");
      assert.ok(await panel.evaluate(e => e.scrollWidth <= e.clientWidth), "trade controls stay within the phone");
    }
    const box = await panel.boundingBox();
    assert.ok(box && (frame === "phone" || box.height <= 480));
    if (frame === "desktop") await activity.evaluate(e => e.scrollIntoView({ block: "center" }));
    const loaded = await rows.count();
    await panel.getByRole("button", { name: "Show more", exact: true }).click();
    await rows.nth(loaded).waitFor({ state: "attached" });
    assert.ok(await panel.evaluate(e => e.scrollTop > 0));
    const before = await rows.count();
    await panel.evaluate(async e => {
      e.scrollTop = e.scrollHeight;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await panel.locator("[data-trade-page]").count(), 0);
    assert.equal(await rows.count(), before);
    await panel.getByRole("button", { name: "Show more", exact: true }).click();
    await rows.nth(before).waitFor({ state: "attached" });
    const scroll = await panel.evaluate(e => e.scrollTop);
    assert.ok(scroll > 0);
    const first = await trades.boundingBox(), at = await panel.boundingBox();
    await activity.getByRole("tab", { name: "Top traders" }).click();
    await activity.locator('[data-activity-panel="top"] li[data-stat]').first().waitFor();
    const after = await trades.boundingBox();
    assert.ok(first && after && Math.abs(first.y - after.y) < 2);
    const end = (panel: Readonly<{ y: number; height: number }> | null) => panel!.y + panel!.height;
    assert.equal(end(await activity.getByRole("tabpanel").boundingBox()), end(at), "every tab's list ends in the same place");
    await trades.click();
    assert.equal(await panel.evaluate(e => e.scrollTop), scroll);
  });
}

/** A slow machine can outlast the older page's three seconds. The list says so, and one press asks again. */
async function olderTrade(panel: Locator, row: Locator) {
  const again = panel.getByRole("button", { name: "Retry older trades" });
  await row.or(again).first().waitFor({ state: "attached", timeout: 30_000 });
  if (await again.count()) await again.evaluate((button: HTMLElement) => button.click());
  await row.waitFor({ state: "attached", timeout: 30_000 });
}

// Fails if what waits for the older trades takes room over the newest ones.
for (const frame of ["phone", "desktop"] as const) test(frame + " the newest trades stay where they are as the older ones arrive", async t => {
  const { page } = await openHome(t, { frame, path });
  const release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  await page.route(({ pathname, searchParams }) => pathname.endsWith("/activity") && searchParams.has("cursor"), async route => {
    await release.promise;
    await route.fallback();
  });
  // The first load may have read the older ones already; this one waits for them.
  await page.reload({ waitUntil: "domcontentloaded" });
  const panel = page.locator('[data-activity-panel="trades"]'), rows = panel.locator('[aria-label="Recent trades"] > li');
  if (frame === "phone") {
    await drawn(page);
    await page.getByRole("tab", { name: /^Trades/ }).click();
  }
  await panel.locator("[data-trade-page]").waitFor({ state: "attached" });
  const top = () => rows.first().evaluate(row => row.getBoundingClientRect().y - row.closest("[data-activity-panel]")!.getBoundingClientRect().y);
  const before = await top(), loaded = await rows.count();
  release.resolve();
  await olderTrade(panel, rows.nth(loaded));
  await panel.locator("[data-trade-page]").waitFor({ state: "detached" });
  assert.equal(await top(), before);
  // A pointer on a row holds the rows, never the way to the older ones.
  if (frame === "phone") return;
  await rows.first().hover();
  await panel.getByRole("button", { name: "Show more", exact: true }).waitFor({ state: "attached" });
  assert.equal(await top(), before);
});

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " coin activity keeps the chosen tab on reload and starts fresh on a new visit", async t => {
    const { page } = await openHome(t, { frame, path });
    const panel = page.getByRole("region", { name: "Trading activity" });
    const tab = (name: string) => panel.getByRole("tab", { name: new RegExp("^" + name) });
    const selected = (name: string) => panel.getByRole("tab", { name: new RegExp("^" + name), selected: true }).waitFor();
    if (frame === "phone") await drawn(page);
    else await selected("Trades");
    await tab("Holders").click();
    await selected("Holders");
    const link = page.url();
    await page.reload({ waitUntil: "domcontentloaded" });
    await selected("Holders");
    const view = panel.locator('[aria-label="Holders view"] :is([aria-pressed="true"], [aria-checked="true"])');
    assert.equal(await view.textContent(), "List");
    await tab("Trades").click();
    await panel.getByRole("list", { name: "Recent trades" }).waitFor();
    await tab("Theses").click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await selected("Theses");
    await page.goto("about:blank");
    await page.goto(link, { waitUntil: "domcontentloaded" });
    if (frame === "desktop") return selected("Trades");
    // A phone starts on the chart, with no list open.
    await tab("Trades").waitFor();
    assert.equal(await panel.getByRole("tab", { selected: true }).count(), 0);
  });
}

/** Every object of an answer with a field this page has never heard of, as a server released after it would send. */
function withLaterField(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withLaterField);
  if (!value || typeof value !== "object") return value;
  return { ...Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withLaterField(item)])), added_later: "x" };
}

const TAB_ROWS = [["Trades", "trades", "li"], ["Top traders", "top", "li"], ["Holders", "holders", "li"], ["Theses", "posts", "article"], ["Vestings", "vestings", "li"], ["Dev", "dev", "li"], ["You", "you", "*"]] as const;

// `older`: without the server's coin lists, Holders is read from the lists before them.
for (const older of [false, true]) test("a field a newer server adds never empties a tab" + (older ? ", read the older way" : ""), async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const later: string[] = [];
  await page.route("**/api/**", async route => {
    if (route.request().method() !== "GET") return route.fallback();
    if (older && route.request().url().includes("/market/pads/")) return route.fulfill({ status: 404, json: {} });
    const response = await route.fetch();
    if (!response.headers()["content-type"]?.includes("json")) return route.fulfill({ response });
    later.push(new URL(route.request().url()).pathname);
    return route.fulfill({ response, json: withLaterField(await response.json()) });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const activity = page.getByRole("region", { name: "Trading activity" });
  await drawn(page);
  const empty: string[] = [];
  for (const [name, key, row] of older ? TAB_ROWS.filter(([name]) => name === "Holders") : TAB_ROWS) {
    await activity.getByRole("tab", { name: new RegExp("^" + name) }).click();
    const panel = activity.locator(`[data-activity-panel="${key}"]`);
    await panel.locator(row).first().waitFor({ timeout: 12_000 }).catch(() => empty.push(`${name}: no rows`));
    const said = await panel.innerText();
    if (/could not|unavailable|retry/i.test(said)) empty.push(`${name}: ${said.slice(0, 200)}`);
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  assert.deepEqual(empty, []);
  assert.ok(later.length > 5, "the answers did carry the field");
});

for (const frame of ["phone", "desktop"] as const) test(frame + " holders page to the last one on demand and keep position", async t => {
  const { page } = await openHome(t, { frame, path });
  const holders = page.locator('[data-activity-panel="holders"]');
  await page.getByRole("tab", { name: /^Holders/ }).click();
  const rows = holders.locator("li[data-stat]"), more = holders.getByRole("button", { name: "Show more", exact: true });
  await rows.nth(49).waitFor({ state: "attached" });
  // An owner's other wallets are in the list from the start, folded behind the first.
  await holders.getByRole("button", { name: /^\+3 wallets/ }).waitFor();
  let loaded = await rows.count();
  while (await more.count()) {
    await more.click();
    await rows.nth(loaded).waitFor({ state: "attached" });
    await holders.locator('[aria-busy="true"]').waitFor({ state: "detached" });
    loaded = await rows.count();
  }
  assert.equal(await rows.evaluateAll(items => new Set(items.map(item => item.getAttribute("data-stat"))).size), loaded, "nobody is listed twice");
  assert.ok(loaded > 100);
  const scroll = await holders.evaluate(e => e.scrollTop);
  assert.ok(scroll > 0);
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await page.getByRole("tab", { name: /^Holders/ }).click();
  assert.equal(await holders.evaluate(e => e.scrollTop), scroll);
});

for (const frame of ["phone", "desktop"] as const) test(frame + " wallets likely of one owner fold and open without moving the rows above", async t => {
  const { page } = await openHome(t, { frame, path });
  const holders = page.locator('[data-activity-panel="holders"]');
  await drawn(page);
  await page.getByRole("tab", { name: /^Holders/ }).click();
  const group = holders.getByRole("button", { name: /^\+3 wallets/ });
  await group.waitFor();
  const others = holders.locator("li[data-member]");
  assert.equal(await others.filter({ visible: true }).count(), 0);
  const heights = await holders.locator("li[data-stat]:visible").evaluateAll(rows => [...new Set(rows.map(row => row.getBoundingClientRect().height))]);
  assert.equal(heights.length, 1, "a grouped row is as high as any other");
  const before = await group.boundingBox();
  await group.click();
  assert.equal(await others.filter({ visible: true }).count(), 3);
  assert.deepEqual(await group.boundingBox(), before);
  await group.press("Enter");
  assert.equal(await others.filter({ visible: true }).count(), 0);
});

for (const frame of ["phone", "desktop"] as const) test(frame + " holders are listed with what is known while the server lacks the fuller list", async t => {
  const { page } = await openHome(t, { frame, path });
  await page.route(url => /\/pads\/coins\/[^/]+\/holders$/.test(url.pathname), route => route.fulfill({ status: 404, json: { error: { code: "not_found", message: "No such route" } } }));
  const holders = page.locator('[data-activity-panel="holders"]');
  await page.getByRole("tab", { name: /^Holders/ }).click();
  await holders.locator("li[data-stat]").nth(9).waitFor({ state: "attached" });
  assert.equal(await holders.getByRole("alert").count(), 0);
  assert.equal(await holders.getByRole("button", { name: "Filters" }).count(), 0, "no choice is offered that the server cannot answer");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
});

test("failed holder pagination offers retry at the bottom and keeps the previous ranks", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("li[data-stat]");
  // A busy answer is asked for once more by itself, so the second is the one that shows.
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.get("offset") === "50",
    route => route.fulfill({ status: 503, json: {} }), { times: 2 });
  await page.getByRole("tab", { name: /^Holders/ }).click();
  await rows.nth(49).waitFor({ state: "attached" });
  await holders.getByRole("button", { name: "Show more", exact: true }).click();
  const retry = holders.getByRole("button", { name: "More could not load. Retry" });
  await retry.waitFor();
  const panel = await holders.boundingBox();
  const button = await retry.boundingBox();
  assert.ok(panel && button && button.y >= panel.y && button.y + button.height <= panel.y + panel.height + 1);
  const listed = await rows.count();
  assert.equal(await holders.getByText("Show more", { exact: true }).count(), 0);
  await retry.click();
  await rows.nth(listed).waitFor({ state: "attached" });
  assert.equal(await retry.count(), 0);
});

test("a link to a trade marks its row", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const row = page.locator('[aria-label="Recent trades"] > li').nth(3);
  const position = (await row.getAttribute("data-stat"))!;
  await page.goto(new URL(path + "?activity=" + encodeURIComponent(position), page.url()).href, { waitUntil: "domcontentloaded" });
  await page.locator('[id="activity-' + position + '"][aria-current="true"]').first().waitFor({ state: "attached" });
});

test("a trade opens in full: its exact amounts, and a link that leads back to its row", async t => {
  const { page, context } = await openHome(t, { frame: "desktop", path });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const row = page.locator('[aria-label="Recent trades"] > li').nth(3);
  const position = (await row.getAttribute("data-stat"))!;
  const opener = row.getByRole("button", { name: /Trade details$/ });
  await opener.click();
  const details = page.getByRole("dialog", { name: /^(Buy|Sell)$/ });
  await details.getByRole("button", { name: /^Copy full amount: / }).waitFor();
  await details.getByRole("button", { name: /^Copy full link to this trade/ }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.endsWith("?activity=" + encodeURIComponent(position)), link);
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  await page.goto(link, { waitUntil: "domcontentloaded" });
  await page.locator('[id="activity-' + position + '"][aria-current="true"]').first().waitFor({ state: "attached" });
});

for (const width of [320, 360, 390, 430]) test("on a phone " + width + " wide the edge cuts through a tab's name, so the row says that it goes on", async t => {
  const { page } = await openHome(t, { frame: "phone", path });
  await page.setViewportSize({ width, height: 660 });
  await drawn(page);
  const shown = () => page.getByRole("region", { name: "Trading activity" }).getByRole("tab").evaluateAll((tabs, edge) => tabs.map(tab => {
    // The name alone: a cut in its number, or in the room kept for one, says nothing.
    const name = document.createRange();
    name.selectNodeContents(document.createTreeWalker(tab, NodeFilter.SHOW_TEXT).nextNode()!);
    const { left, width } = name.getBoundingClientRect();
    return (edge - left) / width;
  }).filter(part => part > 0 && part < 1), width);
  let parts = await shown();
  for (let i = 0; i < 20 && parts.length !== 1; i++) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    parts = await shown();
  }
  assert.equal(parts.length, 1, "one name is cut");
  assert.ok(parts[0]! >= .2 && parts[0]! <= .85, String(parts[0]));
});

test("signed-out fees show both assets, distributions and actual burns without a reward feed", async t => {
  const { page } = await openHome(t, { frame: "phone", path });
  const details = page.getByRole("region", { name: "Coin details" });
  await details.getByText("Sold on the curve", { exact: true }).waitFor();
  await details.getByRole("heading", { name: "Launch history" }).waitFor();
  assert.equal(await details.getByText("August on the stub").count(), 0);
  // The open table covers the page behind it, and Chart puts it away.
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await page.getByRole("button", { name: "Chart", exact: true }).click();
  await details.getByRole("tab", { name: "Fees", exact: true }).click();
  const totals = details.getByRole("region", { name: "Fee allocation" });
  await totals.getByText("0.5 SUI", { exact: true }).waitFor();
  assert.match(await totals.innerText(), /1,000 AUG/);
  assert.match(await totals.innerText(), /Holders\s*27%\s*0\.135 SUI/);
  assert.match(await totals.innerText(), /Spent on buybacks\s*0\.04 SUI\s*Burned\s*30 AUG/);
  assert.equal(await page.getByText(/Rewards & history|Events, newest first|^Events$/).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
});

for (const frame of ["phone", "desktop"] as const) test(frame + " signed out: each trade action opens on its side and leads to sign-in", async t => {
  const { page } = await openHome(t, { frame, path, signedIn: false });
  if (frame === "phone") for (const side of ["Buy", "Sell"] as const) {
    await page.locator("[data-coin-trade-dock]").getByRole("button", { name: side, exact: true }).click({ timeout: 30_000 });
    const sheet = page.getByRole("dialog", { name: "Trade $AUG" });
    await sheet.getByRole("tab", { name: side, exact: true, selected: true }).waitFor();
    assert.equal(await sheet.getByText(/Balance|Available/).count(), 0);
    if (side === "Sell") { await sheet.getByRole("button", { name: "Sign in", exact: true }).click(); break; }
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  } else await page.locator("[data-coin-page]").getByRole("button", { name: "Sign in", exact: true }).first().click({ timeout: 30_000 });
  // The sign-in sheet with a Privy session, else the sign-in page: both head "Join Blast".
  await page.getByRole("heading", { name: "Join Blast" }).waitFor({ timeout: 30_000 });
});
