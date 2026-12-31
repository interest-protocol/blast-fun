import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";

import { HOME_HOLDERS_DEFAULT } from "@blast/core/modules/social/contracts/coin-market.ts";
import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { candleBucketStart } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { holdersCursor } from "@blast/core/modules/launchpad-contract/holders.ts";
import { encodeCursor, decodeCursor } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { wireProvenance } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { FIXTURE_ALPHA_THESES } from "../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { launchIdOf } from "../stub/board.ts";
import { launchThesesAnswer } from "../stub/coin-page.ts";
import { COINS, openHome, stub } from "../lib/home.ts";

const path = "/coin/" + encodeURIComponent(COINS.AUG!.coinType);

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
    assert.match(await written.innerText(), /still holds/);
    await page.getByText(/^Your next thesis opens at/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  });
}

async function prepareCoinRefresh(t: TestContext, page: Page, frame: string, pool: boolean, trade: string) {
  // The stub has no position in a pool coin. Stand in for the same two cards on both
  // visits so the fallback for a closed position cannot expire mid-test.
  const slot = frame === "phone" ? '[aria-label="Price chart"]' : "#coin-trade";
  const showCards = async () => {
    const hosts = page.locator(slot + " [data-coin-slot]:not([data-phone-preview])");
    await hosts.nth(1).waitFor({ state: "attached" });
    await hosts.evaluateAll(slots => {
      for (const host of slots) {
        const card = document.createElement("section");
        card.dataset.coinSurface = "";
        card.style.height = host.getAttribute("data-coin-slot") === "position" ? "87.125px" : "128px";
        host.append(card);
      }
    });
  };
  if (pool) {
    await page.locator(trade + " > button").first().waitFor({ timeout: 30_000 });
    await showCards();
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
    if (pool) await showCards();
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

/** Home lists no such coin, so nothing counts its trades: once that is known, a desktop still has the block over the ticket. */
async function blockHeld(page: Page, listedDesktop: boolean) {
  if (listedDesktop) await page.locator("[data-coin-flow]:visible").filter({ hasText: /Buys \u2014/ }).waitFor({ timeout: 30_000 });
}

for (const [frame, coinPath] of [["phone", path], ["tablet", path], ["desktop", path], ["phone", poolPath], ["desktop", poolPath]] as const) {
  const pool = coinPath === poolPath;
  test((pool ? "pool " : "") + frame + " hard refresh keeps the plot and both trade targets still through hydration", async t => {
    const { page } = await openHome(t, {
      frame: frame === "tablet" ? "desktop" : frame, path: coinPath, reducedMotion: true,
    });
    if (frame === "tablet") await page.setViewportSize({ width: 820, height: 1024 });
    if (pool) {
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
      assert.equal((await box(slot + ' [data-coin-slot="orders"] > span')).height, 128);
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
      assert.equal(Math.round(early[0]!.y - before.y - before.height), 20, "reserve one compact feed warning above the dock");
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
  test(frame + " candle values stay above the canvas while inspecting and switching chart styles", async t => {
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
      assert.ok(bounds.fits && bounds.bottom <= (await plot.boundingBox())!.y + 1);
    };
    await check();
    const smoothed = row.locator("[data-heikin-ashi]");
    await smoothed.waitFor();
    const chooseStyle = async (label: string) => {
      if (frame === "phone") {
        await page.getByText("Chart tools", { exact: true }).first().click();
        await page.locator('[aria-label^="Chart range and interval"]').first().click();
      } else {
        await page.locator('[aria-label^="Chart style:"]').first().click();
      }
      await page.getByText(label, { exact: true }).last().click();
      if (frame === "phone") await page.getByRole("button", { name: "Done", exact: true }).last().click();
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
    await activity.getByRole("tab", { name: "Trades", selected: true }).waitFor();
    assert.deepEqual(await activity.getByRole("tab").allInnerTexts(), ["Trades", "Top traders", "Holders", "Theses", "Vestings"]);
    assert.equal(await activity.locator('[data-activity-panel="holders"] tr').count(), 0, "holders wait for the first visit");
    await rows.nth(24).waitFor({ state: "attached", timeout: 30_000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    const chart = page.locator('[class*="marketChart"]').first();
    assert.equal(await chart.evaluate(e => getComputedStyle(e, "::before").backgroundImage), "none");
    if (frame === "phone") {
      assert.equal(await activity.evaluate(e => getComputedStyle(e).backgroundImage), "none");
      assert.ok(await panel.evaluate(e => e.scrollWidth <= e.clientWidth), "trade controls stay within the phone");
      const filter = panel.getByRole("switch", { name: /Hide under/ });
      const edge = await filter.evaluate(e => e.getBoundingClientRect().right);
      const listEdge = await rows.first().evaluate(e => e.getBoundingClientRect().right);
      assert.ok(Math.abs(edge - listEdge) <= 1, `trade filter ends at ${edge}, rows at ${listEdge}`);
      assert.ok(await activity.getByRole("tablist").evaluate(e => e.scrollWidth <= e.clientWidth));
    }
    const box = await panel.boundingBox();
    assert.ok(box && box.height <= 480);
    await activity.evaluate(e => e.scrollIntoView({ block: "center" }));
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
    const first = await trades.boundingBox();
    await activity.getByRole("tab", { name: "Top traders" }).click();
    await activity.getByText("No ranked traders yet").waitFor();
    const after = await trades.boundingBox();
    assert.ok(first && after && Math.abs(first.y - after.y) < 2);
    assert.equal((await activity.getByRole("tabpanel").boundingBox())!.height, box.height, "empty and populated panels share one height");
    await trades.click();
    assert.equal(await panel.evaluate(e => e.scrollTop), scroll);
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " coin activity keeps the chosen tab on reload and starts fresh on a new visit", async t => {
    const { page } = await openHome(t, { frame, path });
    const panel = page.getByRole("region", { name: "Trading activity" });
    const tab = (name: string) => panel.getByRole("tab", { name, exact: true });
    const selected = (name: string) => panel.getByRole("tab", { name, exact: true, selected: true }).waitFor();
    await selected("Trades");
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
    await selected("Trades");
  });
}

test("holders page to the last rank on demand, keep position and copy the full address", async t => {
  const { page, context } = await openHome(t, { frame: "phone", path });
  const holders = page.locator('[data-activity-panel="holders"]');
  await page.getByRole("button", { name: /^Show [0-9]+ holders/ }).click();
  const rows = holders.locator("tr[data-stat]");
  await rows.nth(49).waitFor({ state: "attached" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = rows.first().getByRole("button", { name: /^Copy wallet address for/ });
  assert.ok((await copy.boundingBox())!.height >= 44);
  await copy.click();
  await rows.first().getByRole("button", { name: "Copied" }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^0x[0-9a-f]{64}$/);
  const count = (await stub.state()).coins.find(coin => coin.coinType === COINS.AUG!.coinType)!.holders;
  for (let loaded = 50; loaded < count; loaded += 50) {
    const rank = Math.min(loaded + 50, count);
    await holders.evaluate(e => { e.scrollTop = e.scrollHeight; });
    assert.equal(await rows.count(), loaded);
    await holders.getByRole("button", { name: "Show more", exact: true }).click();
    await rows.nth(rank - 1).waitFor({ state: "attached" });
  }
  await holders.evaluate(e => { e.scrollTop = e.scrollHeight; });
  await holders.getByRole("button", { name: "Show more", exact: true }).waitFor({ state: "hidden" });
  assert.equal(await rows.count(), count);
  assert.equal(await rows.evaluateAll(items => new Set(items.map(item => item.getAttribute("data-stat"))).size), count);
  assert.equal(await holders.getByText("Showing the top 100 accounts", { exact: true }).count(), 0);
  const scroll = await holders.evaluate(e => e.scrollTop);
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await page.getByRole("tab", { name: /^Holders/ }).click();
  assert.equal(await holders.evaluate(e => e.scrollTop), scroll);
});

for (const frame of ["desktop", "phone"] as const) test("holder thesis expands only on request on " + frame, async t => {
  const { page } = await openHome(t, { frame, path });
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("tr[data-stat]");
  const post = FIXTURE_ALPHA_THESES.theses[2]!;
  const launchId = launchIdOf(COINS.AUG!.n);
  const items = (["bullish", "bearish", "neutral"] as const).map((stance, i) => ({
    ...post, launchId, stance, body: "My view on supply " + (i + 1) + (i === 0 ? ". Volume is picking up and liquidity is holding.".repeat(18) : ""),
    id: post.id.slice(0, -1) + i, thesisId: post.thesisId.slice(0, -1) + i,
    disclosure: { ...post.disclosure, walletAddress: "0x" + (COINS.AUG!.n * 1000 + i + 1).toString(16).padStart(64, "a") },
  }));
  await page.route(url => url.pathname.endsWith("/theses"), async route => {
    const response = await route.fetch();
    const json = await response.json();
    const older = new URL(route.request().url()).searchParams.has("cursor");
    const data = older ? { items: items.slice(1), nextCursor: null } : { items: items.slice(0, 1), nextCursor: "older" };
    await route.fulfill({ response, json: { launchId, theses: { ...json.theses, state: "available", data } } });
  });
  await page.getByRole("tab", { name: "Holders", exact: true }).click();
  await rows.first().waitFor();
  await holders.scrollIntoViewIfNeeded();
  const first = rows.first().getByRole("button", { name: "Holder 1 thesis" });
  await first.waitFor();
  const height = (await rows.first().boundingBox())!.height;
  assert.equal(await holders.getByText(/My view on supply/).count(), 0);
  assert.equal(await rows.nth(3).getByRole("button", { name: /thesis/ }).count(), 0);
  for (const [i, label] of ["Bullish", "Bearish", "Neutral"].entries()) {
    const row = rows.nth(i);
    const trigger = row.getByRole("button", { name: "Holder " + (i + 1) + " thesis" });
    await trigger.click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    await row.getByText(label, { exact: true }).waitFor();
    await row.getByText(items[i]!.body, { exact: true }).waitFor();
    const read = row.getByRole("button", { name: "Read full thesis" });
    if (i === 0) {
      await read.waitFor();
      assert.ok((await read.boundingBox())!.height <= 49);
      await read.click();
      const dialog = page.getByRole("dialog", { name: "Bullish thesis" });
      await dialog.waitFor();
      await dialog.getByText(items[i]!.body, { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    } else {
      assert.equal(await read.count(), 0);
    }
    assert.equal(await holders.getByText(/My view on supply/).count(), 1);
  }
  await rows.nth(2).getByRole("button", { name: /thesis/ }).click();
  assert.equal(await holders.getByText(/My view on supply/).count(), 0);
  assert.equal((await rows.first().boundingBox())!.height, height);
});

function walletSnapshot(url: URL) {
  const shape = holdersCursor(launchIdOf(COINS.AUG!.n));
  const cursor = url.searchParams.get("cursor");
  const offset = cursor ? Number(BigInt(decodeCursor(cursor, shape).tie[1]!)) : 0;
  const count = 279;
  const provenance: Record<string, unknown> = { ...wireProvenance(Date.now(), 1000), network: "mainnet" };
  const holders = Array.from({ length: Math.min(count - offset, Number(url.searchParams.get("limit"))) }, (_, i) => ({
    address: "0x" + (offset + i + 1).toString(16).padStart(64, "0"), balance: "1", share_bps: "35",
  }));
  return {
    provenance, coin: COINS.AUG!.coinType, holder_count: String(count), held_supply: String(count), holders,
    snapshot: { state: "complete", checkpoint: provenance.checkpoint, timestamp_ms: provenance.timestamp_ms },
    top_1: { amount: "1", share_bps: "35" }, top_10: { amount: "10", share_bps: "358" },
    next_cursor: offset + holders.length < count ? encodeCursor(shape, [], ["1".padStart(20, "0"), holders.at(-1)!.address]) : null,
  };
}

for (const frame of ["desktop", "phone"] as const) test(`all 279 wallets page separately from the legacy account ranking on ${frame}`, async t => {
  const { page } = await openHome(t, { frame, path });
  let fail = true;
  let moved = frame === "phone";
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.get("view") === "snapshot", async route => {
    const url = new URL(route.request().url());
    if (fail && url.searchParams.has("cursor")) {
      fail = false;
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    const result = walletSnapshot(url);
    if (moved && !result.next_cursor) {
      moved = false;
      result.holders.pop();
    }
    await route.fulfill({ json: result });
  });
  const leader = "0x" + "1".padStart(64, "0");
  await page.route(url => url.pathname.endsWith("/smart-money") && url.searchParams.has("leaderboard"),
    route => route.fulfill({ json: { asOfMs: Date.now(), wallets: [{ wallet: leader, smart: true }] } }));
  let denyAccountRead = false;
  const limits: number[] = [];
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.has("holder_wallet"), async route => {
    const url = new URL(route.request().url());
    if (denyAccountRead) return route.fulfill({ status: 503, json: {} });
    limits.push(Number(url.searchParams.get("limit") ?? HOME_HOLDERS_DEFAULT));
    url.searchParams.delete("after_rank");
    if (frame === "phone") url.searchParams.set("limit", "3");
    await route.fallback({ url: url.href });
  });
  await page.getByRole("tab", { name: "Holders", exact: true }).click();
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("tr[data-stat]");
  const more = holders.getByRole("button", { name: "Show more", exact: true });
  await holders.getByRole("radio", { name: "Wallets · 279" }).waitFor({ timeout: 30_000 });
  await rows.nth(99).waitFor({ state: "attached" });
  await rows.first().scrollIntoViewIfNeeded();
  const smart = rows.first().getByRole("button", { name: "Smart Money" });
  if (frame === "phone") await smart.locator('[data-wallet-label="smart-money"] svg').waitFor();
  await smart.click();
  const tags = page.getByRole("dialog", { name: "Wallet tags" });
  await tags.waitFor();
  assert.match(await tags.innerText(), /Smart Money[\s\S]*Top 50 by net realized profit on Blast, in profit only/);
  await page.keyboard.press("Escape");
  assert.equal(await rows.getByRole("button", { name: "Smart Money" }).count(), 1);
  const firstRank = rows.first().getByRole("button", { name: "Holder 1 details" });
  assert.equal(await firstRank.count(), 0, "balances need no disclosure");
  if (frame === "phone") {
    const viewport = page.viewportSize()!;
    for (const width of [320, viewport.width]) {
      await page.setViewportSize({ ...viewport, width });
      const geometry = await rows.evaluateAll(items => items.slice(0, 3).map(item => {
        const row = item.getBoundingClientRect();
        const filter = item.querySelector("[data-wallet-filter]")!.getBoundingClientRect();
        const copy = item.querySelector('button[aria-label^="Copy wallet address for"]')!.getBoundingClientRect();
        return [row.height, filter.left - row.left, copy.top - row.top, copy.left - row.left];
      }));
      assert.deepEqual(geometry[0], geometry[1], "a Smart Money tag never shifts wallet actions or stretches its row");
      assert.deepEqual(geometry[1], geometry[2]);
    }
    const position = rows.first().getByRole("button", { name: /^Copy full balance:/ });
    assert.match(await position.innerText(), /≈0/);
    await position.click();
    await page.getByText("Copied balance", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "0.000001");
    assert.equal(await holders.getByText("One row per wallet.").count(), 0);
    // On narrow screens the wallet name links to the wallet instead of a separate explorer icon.
    const wallet = rows.first().getByRole("link", { name: /0x1/ });
    assert.ok((await wallet.boundingBox())!.height >= 44);
  } else {
    await holders.getByRole("columnheader", { name: "Balance" }).waitFor();
    const explorer = rows.first().getByRole("link", { name: /View wallet/ });
    const explorerBox = (await explorer.boundingBox())!;
    const row = (await rows.first().boundingBox())!;
    assert.equal((await explorer.innerText()).trim(), "", "the explorer is icon-only");
    assert.ok(row.y + row.height - explorerBox.y - explorerBox.height >= 7.5, "details sit inside the row highlight");
    assert.ok(explorerBox.height >= 31.5, "the explorer link has a usable target");
  }
  await more.click();
  const retry = holders.getByRole("button", { name: "Retry" });
  await retry.waitFor();
  assert.equal(await rows.count(), 100);
  await retry.click();
  await rows.nth(199).waitFor({ state: "attached" });
  await more.click();
  if (frame === "phone") {
    await holders.getByText("Balances changed while you scrolled.", { exact: false }).waitFor();
    assert.equal(await rows.count(), 278);
    await retry.click();
  }
  await rows.nth(278).waitFor({ state: "attached" });
  const extraScroll = await page.locator("main").evaluate(main =>
    document.documentElement.scrollHeight - (main.getBoundingClientRect().bottom + window.scrollY));
  assert.ok(extraScroll <= 1, "offscreen holder rows must not extend the document beyond the coin page");
  await more.waitFor({ state: "hidden" });
  const below = await holders.evaluate(e => e.scrollHeight - e.clientHeight - e.scrollTop);
  assert.ok(below > 1, "no button once every row is on the page, though there is more to scroll");
  assert.equal(await rows.count(), 279);
  assert.equal(await rows.evaluateAll(items => new Set(items.map(item => item.getAttribute("data-stat"))).size), 279);
  assert.equal(await holders.getByText("Showing the top 100 accounts").count(), 0);
  await holders.evaluate(e => { e.scrollTop = 0; });
  const reads = limits.length;
  const accounts = holders.getByRole("radio", { name: /^Accounts/ });
  await holders.getByRole("radio", { name: frame === "phone" ? "Accounts · 3" : "Accounts", exact: true }).waitFor();
  const target = await accounts.boundingBox();
  await accounts.click();
  await holders.getByRole("radio", { name: "Accounts", checked: true }).waitFor();
  await rows.nth(frame === "phone" ? 2 : 49).waitFor({ state: "attached" });
  assert.equal((await accounts.boundingBox())?.x, target?.x, "account switch stays in place");
  assert.ok(limits.length > reads, "account permissions were revalidated");
  if (frame === "phone") {
    assert.equal(await rows.count(), 3);
    return;
  }
  await more.click();
  await rows.nth(99).waitFor({ state: "attached" });
  assert.equal(await rows.count(), 100);
  await holders.getByRole("radio", { name: "Accounts", exact: true }).waitFor();
  assert.deepEqual([...new Set(limits)], [50, 100]);
  assert.equal(await holders.getByText("Showing the top 100 accounts", { exact: true }).count(), 1);
  await holders.evaluate(e => { e.scrollTop = e.scrollHeight; });
  await more.waitFor({ state: "hidden" });
  const wallets = holders.getByRole("radio", { name: "Wallets · 279" });
  await wallets.click();
  await rows.nth(278).waitFor({ state: "attached" });
  denyAccountRead = true;
  await holders.getByRole("radio", { name: "Accounts" }).click();
  await retry.waitFor();
  await wallets.click();
  await rows.nth(278).waitFor({ state: "attached" });
});

test("failed holder pagination offers retry at the bottom and keeps the previous ranks", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const holders = page.locator('[data-activity-panel="holders"]');
  const rows = holders.locator("tr[data-stat]");
  await page.route(url => url.pathname.endsWith("/holders") && url.searchParams.get("after_rank") === "50",
    route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.getByRole("tab", { name: /^Holders/ }).click();
  await rows.nth(49).waitFor({ state: "attached" });
  await holders.getByRole("button", { name: "Show more", exact: true }).click();
  const retry = holders.getByRole("button", { name: "Retry", exact: true });
  await retry.waitFor();
  const panel = await holders.boundingBox();
  const button = await retry.boundingBox();
  assert.ok(panel && button && button.y >= panel.y && button.y + button.height <= panel.y + panel.height + 1);
  assert.equal(await rows.count(), 50);
  assert.equal(await holders.getByText("Show more", { exact: true }).count(), 0);
  await retry.click();
  await rows.nth(99).waitFor({ state: "attached" });
  assert.equal(await retry.count(), 0);
});

test("an open receipt pauses history loading and the timestamp links back to the exact trade", async t => {
  const { page } = await openHome(t, { frame: "desktop", path });
  const panel = page.locator('[data-activity-panel="trades"]');
  await page.getByRole("tab", { name: /^Trades/ }).click();
  await panel.waitFor({ state: "visible" });
  const row = panel.locator('[aria-label="Recent trades"] > li').first();
  const receipt = row.locator("button[aria-controls][aria-expanded]").first();
  // Let the first screen fill before checking that an open receipt pauses paging.
  await panel.locator('[aria-label="Recent trades"] > li').nth(24).waitFor({ state: "attached", timeout: 30_000 });
  const more = panel.getByRole("button", { name: "Show more", exact: true });
  await more.waitFor();
  const cursors: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/activity") && url.searchParams.has("cursor")) cursors.push(url.search);
  });
  await receipt.press("Enter");
  assert.equal(await receipt.getAttribute("aria-expanded"), "true");
  await more.waitFor({ state: "hidden" });
  await panel.evaluate(async e => {
    e.scrollTop = e.scrollHeight;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await panel.evaluate(e => e.scrollTop > 0), true);
  assert.deepEqual(cursors, []);
  await panel.evaluate(e => { e.scrollTop = 0; });
  await receipt.press("Enter");
  await panel.getByRole("switch", { name: /Hide under/ }).focus();
  await more.waitFor();
  const link = row.locator('a[href*="activity="]').first();
  const position = (await link.getAttribute("href"))!.split("activity=")[1]!;
  await link.click();
  await page.locator('[id="activity-' + position + '"][aria-current="true"]').first().waitFor({ state: "attached" });
  assert.equal(await panel.getByText("Flow", { exact: true }).count(), 0);
});

test("signed-out fees show both assets, distributions and actual burns without a reward feed", async t => {
  const { page } = await openHome(t, { frame: "phone", path });
  const details = page.getByRole("region", { name: "Coin details" });
  await details.getByText("Sold on the curve", { exact: true }).waitFor();
  await details.getByRole("heading", { name: "Launch history" }).waitFor();
  assert.equal(await details.getByText("August on the stub").count(), 0);
  await page.getByRole("tab", { name: /^Trades/ }).click();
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
