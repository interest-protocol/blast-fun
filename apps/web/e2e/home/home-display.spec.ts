import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator } from "playwright-core";
import { APP_HOME_PREFS_COOKIE, type AppHomePrefs } from "../../src/components/social/app-home/app-home-model.ts";

import { page as homePage, POPULATED } from "../../test/fixtures/workspace/home-tabs-fixtures.ts";
import { alive, BASE_URL, eventually, openHome, stub, waitForDesktopToolbar } from "../lib/home.ts";
import { COINS, poolOf } from "../stub/board.ts";

const SIX = ["new", "graduating", "graduated", "positions", "live", "movers"] as const;

/** Drawn for the eye: Copy, follow and the links can stand in a row for the keyboard alone, cut away whole. */
const drawn = (control: Locator) => control.evaluate((node) => {
  for (let part: Element | null = node; part && !part.matches(".k-qb"); part = part.parentElement) if (getComputedStyle(part).clipPath !== "none") return false;
  return node.checkVisibility();
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home keeps one row height per mode, remembers Focus and opens Top 10 on desktop`, async (t) => {
    const { page, row, live } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
    const heights = frame === "phone" ? { standard: 64, focus: 88 } : { standard: 72, focus: 92 };
    const check = async (mode: keyof typeof heights) => {
      const expected = heights[mode];
      for (const width of frame === "phone" ? [320, 390] : [1054, 1280, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await row("MOON").waitFor();
        await page.locator(`[data-density="${mode}"]`).waitFor({ state: "attached" });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        // A streamed fallback can detach on reload. Collect the entire sample in one frame.
        const sample = await page.waitForFunction(({ phone, height }) => {
          const selector = phone ? "[data-phone-home] [data-list-row]" : ".lane-col .k-qb";
          const heights = [...document.querySelectorAll(selector)].slice(0, 6).map((item) => item.getBoundingClientRect().height);
          return heights[0] === height ? heights : null;
        }, { phone: frame === "phone", height: expected });
        const rows = await sample.jsonValue();
        assert.ok(rows);
        assert.ok(rows.length >= 3, `missing rows at ${width}px`);
        assert.deepEqual([...new Set(rows)], [expected], `row heights at ${width}px`);
        // Desktop reserves a scrollbar gutter even when the OS draws no scrollbar.
        const layout = await page.evaluate(() => ({
          viewport: window.innerWidth, content: document.body.clientWidth,
          scroll: document.documentElement.scrollWidth,
        }));
        assert.equal(layout.viewport, width);
        assert.ok(layout.content <= width);
        assert.equal(layout.scroll, layout.content, `horizontal overflow at ${width}px`);
        // Measure the rendered paths, including CSS scaling and the actual stroke on each form.
        const tiles = await page.locator("[data-coin-tile]:visible").evaluateAll((items) => items.map((item) => {
          const logo = item.querySelector(".k-tile")!.getBoundingClientRect();
          const badge = item.querySelector("[data-coin-check]")?.getBoundingClientRect();
          const track = item.querySelector<SVGPathElement>(".lr-rsvg .tr");
          const gaps = [];
          if (track) {
            const path = track.getBoundingClientRect();
            const half = parseFloat(getComputedStyle(track).strokeWidth) * track.getScreenCTM()!.a / 2;
            gaps.push(logo.left - path.left - half, logo.top - path.top - half,
              path.right - logo.right - half, path.bottom - logo.bottom - half);
          }
          return { gaps, badge: badge && badge.right > logo.left && badge.top < logo.bottom &&
            badge.left < logo.left + logo.width / 2 && badge.bottom > logo.top + logo.height / 2 };
        }));
        assert.ok(tiles.some(({ gaps }) => gaps.length), `missing progress at ${width}px`);
        assert.ok(tiles.some(({ badge }) => badge !== undefined), `missing verification at ${width}px`);
        for (const { gaps, badge } of tiles) {
          assert.ok(gaps.every((gap) => Math.abs(gap) < 0.1), `progress at ${width}px: ${gaps}`);
          assert.notEqual(badge, false, `detached check at ${width}px`);
        }
      }
    };
    await live({ scope: "home_lanes" });
    await check("standard");
    assert.equal(await rankings.count(), frame === "phone" ? 0 : 1);
    const profile = page.locator("button[data-header-profile]:visible").first();
    assert.equal(await page.getByRole("button", { name: "Display", exact: true }).count(), 0);
    await profile.click();
    const shortcuts = page.getByRole("menuitem", { name: "Keyboard shortcuts", exact: true });
    const display = page.getByRole("menuitem", { name: "Display", exact: true });
    await display.waitFor();
    if (frame === "desktop") {
      assert.equal(await display.getAttribute("aria-keyshortcuts"), "D");
      await shortcuts.click();
      const guide = page.getByRole("dialog", { name: "Hotkeys", exact: true });
      await guide.getByRole("button", { name: "Display hotkey, D. Change" }).waitFor();
      await page.keyboard.press("Escape");
      await guide.waitFor({ state: "hidden" });
      await page.keyboard.press("d");
      await page.getByRole("radio", { name: "Standard", checked: true }).waitFor();
      await page.keyboard.press("Escape");
      await profile.click();
    } else {
      assert.equal(await shortcuts.count(), 0);
    }
    await display.click();
    await page.getByRole("radio", { name: "Focus", exact: true }).click();
    await page.keyboard.press("Escape");
    await check("focus");
    await page.reload();
    await live({ scope: "home_lanes" });
    await check("focus");
    const toggle = page.getByRole("button", { name: "Top 10", exact: true });
    if (frame === "phone") {
      assert.equal(await toggle.count(), 0);
      assert.equal(await rankings.count(), 0);
      return;
    }
    await waitForDesktopToolbar(page);
    await rankings.getByRole("link").nth(9).waitFor();
    assert.deepEqual(await rankings.getByRole("link").evaluateAll(links => links.map(link => link.firstElementChild?.textContent)),
      Array.from({ length: 10 }, (_, i) => `#${i + 1}`));
    const strip = (await rankings.boundingBox())!;
    const button = (await toggle.boundingBox())!;
    assert.ok(strip.y >= button.y + button.height,
      `Top 10 stays clear of navigation at ${strip.y}px`);
    await toggle.click();
    await rankings.waitFor({ state: "detached" });
  });
}

test("phone: wide Trending tiles keep their ring and grid progress stays with its artwork", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await page.setViewportSize({ width: 440, height: 900 });
  await row("MOON").first().waitFor();
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const rings = page.locator("[data-coin-tile] :is(.lr-ring,.lr-r40):has(.lr-rsvg):visible");
  await rings.first().waitFor();
  const boxes = await rings.evaluateAll((items) => items.map((item) => {
    const logo = item.querySelector(".k-tile")!.getBoundingClientRect();
    const track = item.querySelector<SVGPathElement>(".lr-rsvg .tr")!;
    const svg = track.getBoundingClientRect();
    const stroke = parseFloat(getComputedStyle(track).strokeWidth) * track.getScreenCTM()!.a;
    return { logo: logo.width, inner: svg.width - stroke,
      x: svg.left + svg.width / 2 - logo.left - logo.width / 2,
      y: svg.top + svg.height / 2 - logo.top - logo.height / 2 };
  }));
  for (const { logo, inner, x, y } of boxes) {
    assert.ok(Math.abs(logo - inner) < 0.1 && Math.abs(x) < 0.1 && Math.abs(y) < 0.1, JSON.stringify({ logo, inner, x, y }));
  }
  await page.getByRole("tab", { name: "Launches", exact: true }).click();
  await page.getByRole("radio", { name: "Show as grid", exact: true }).click();
  const bars = page.locator(".lg-cw progress:visible");
  await bars.first().waitFor();
  const gaps = await bars.evaluateAll((items) => items.map((bar) => {
    const art = bar.closest(".lg-cw")!.querySelector(".lg-img")!.getBoundingClientRect();
    const progress = bar.getBoundingClientRect();
    return progress.left >= art.left - 1 && progress.right <= art.right + 1 &&
      progress.top >= art.bottom && progress.top - art.bottom <= 16;
  }));
  assert.ok(gaps.every(Boolean), "each progress bar sits directly below its artwork");
});

test("desktop: adjacent coins exchange previews and actions without delaying the new row", async t => {
  const { page, row, setReducedMotion } = await openHome(t, { frame: "desktop", signedIn: true });
  const first = row("AUG");
  const next = row("NIGHT");
  await page.locator("button[data-header-profile]:visible").first().waitFor();
  await first.locator(".lr2-lnk").hover();
  const preview = page.locator("[data-open]:has(> section [data-level])");
  await preview.getByText("AUG", { exact: true }).waitFor();
  const dock = next.locator(".lr-qbo");
  const position = await dock.boundingBox();
  await page.waitForFunction(() => {
    const active = document.querySelector(".k-qb:hover > .lr-qbo");
    const card = document.querySelector("[data-open]:has(> section [data-level])");
    return active && card && getComputedStyle(active).opacity === "1" && getComputedStyle(card).opacity === "1";
  });
  const fades = await page.evaluateHandle(() => {
    const started = new Set<string>();
    const quote = document.querySelector('.k-qb[data-t="AUG"] .lr-end')!;
    const top = quote.getBoundingClientRect().top;
    document.addEventListener("transitionrun", event => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || event.propertyName !== "opacity") return;
      if (el.matches('.k-qb[data-t="AUG"] > .lr-qbo')) {
        // A slow frame can deliver transitionrun after the entire fade has finished.
        if (getComputedStyle(el).opacity === "0" || quote.getBoundingClientRect().top === top) started.add("actions exit");
      }
      if (el.matches("[data-ending-style]") && el.querySelector("strong")?.textContent === "AUG") started.add("preview exit");
      if (el.matches('.k-qb[data-t="NIGHT"] > .lr-qbo')) started.add("actions");
      if (el.matches("[data-open]:has(> section [data-level])") && el.querySelector("strong")?.textContent === "NIGHT") started.add("preview");
    }, true);
    return started;
  });
  await next.locator(".lr2-lnk").hover();
  await preview.getByText("NIGHT", { exact: true }).waitFor();
  await page.waitForFunction(started => started.size === 4, fades);
  assert.equal(await preview.count(), 1);
  assert.deepEqual(await dock.boundingBox(), position);
  assert.equal(await dock.evaluate(el => getComputedStyle(el).transitionDelay), "0s");
  const fade = await dock.evaluate(el => getComputedStyle(el).transitionDuration);
  assert.equal(await preview.evaluate(el => getComputedStyle(el).transitionDuration), fade);
  assert.equal(await next.locator(".lr-end").evaluate(el => getComputedStyle(el).animationName), "none");
  const previous = first.locator(".lr-qbo");
  assert.equal(await previous.evaluate(el => getComputedStyle(el).pointerEvents), "none");
  const exit = await previous.evaluate(el => getComputedStyle(el).transitionDuration);
  assert.equal(await first.locator(".lr-end").evaluate(el => getComputedStyle(el).transitionDelay), exit);
  assert.ok(parseFloat(exit) < parseFloat(fade));
  assert.equal(await first.locator(".lr2").evaluate(el => getComputedStyle(el).transitionDuration), exit);
  await first.locator("[data-signals]").waitFor();
  assert.equal(await previous.evaluate(el => getComputedStyle(el).opacity), "0");
  await first.locator(".lr2-lnk").hover();
  await next.locator(".lr2-lnk").hover();
  await preview.getByText("NIGHT", { exact: true }).waitFor();
  assert.deepEqual(await dock.boundingBox(), position);
  await setReducedMotion(true);
  await first.locator(".lr2-lnk").hover();
  await preview.getByText("AUG", { exact: true }).waitFor();
  assert.equal(await first.locator(".lr-qbo").evaluate(el => getComputedStyle(el).transitionDuration), "0s");
  assert.equal(await preview.evaluate(el => getComputedStyle(el).transitionDuration), "0s");
});

test("desktop: a coin preview stays beside the row over Buy and the tabs hold still", async t => {
  const { page, row } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await row("AUG").first().waitFor();
  await page.locator("button[data-header-profile]:visible").first().waitFor();
  const item = page.locator('.k-qb[data-t="AUG"]:visible').first();
  const signals = item.locator("[data-signals]");
  await signals.locator("svg.k-spark").waitFor();
  await signals.getByRole("img", { name: "21 buys and 7 sells in the last 24 hours" }).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const slot = await signals.boundingBox();
  // The level is read on the first hover and brings its own line: the preview has its size once the level is in.
  const risk = page.locator("div:has(> [data-level]:not([data-level=pending]))").first();
  await item.locator(".lr2-lnk").hover();
  await risk.waitFor();
  assert.equal(await signals.isVisible(), false);
  const before = await risk.boundingBox();
  await item.locator(".k-qbuy").hover();
  await page.getByText(/Buy .* in one tap/).first().waitFor();
  assert.deepEqual(await risk.boundingBox(), before);
  assert.equal(await signals.isVisible(), false);
  const tab = page.getByRole("tab", { name: /Launches/ });
  await tab.hover();
  await risk.waitFor({ state: "hidden" });
  await signals.waitFor();
  assert.deepEqual(await signals.boundingBox(), slot);
  await item.locator(".lr2-lnk").focus();
  assert.equal(await signals.isVisible(), false);
  await tab.focus();
  await signals.waitFor();
  const position = await tab.boundingBox();
  await page.getByRole("button", { name: "Top 10", exact: true }).click();
  await page.getByRole("navigation", { name: "Top 10 trending coins" }).waitFor({ state: "detached" });
  assert.deepEqual(await tab.boundingBox(), position);
  for (const name of ["Trending", "Theses", "Launches"]) {
    await page.getByRole("tab", { name: new RegExp(name) }).click();
    assert.equal((await tab.boundingBox())?.y, position?.y);
  }
});

/** On 2026-12-27 a ring stood outside its picture: those coins came out 4px larger than the others and off the page's line, and a phone's picture had 6px over it and 14px under it. */
for (const frame of ["desktop", "phone"] as const) for (const density of ["Standard", "Focus"] as const) {
  test(`${frame} ${density}: a coin's picture is one size with and without its ring, with even room over and under it`, async t => {
    // Without the panels beside them the lanes are wide.
    const { page, row } = await openHome(t, { frame, signedIn: true, reducedMotion: true, cookies: density === "Focus" ? { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ focus: true })) } : {} });
    // The phone's Trending has both kinds in one list, the desktop has them in neighboring lanes.
    if (frame === "phone") await page.getByRole("tab", { name: "Trending", exact: true }).click();
    await row("AUG").first().waitFor();
    await row("SNOW").first().waitFor();
    const squares = await page.evaluate(() => ["AUG", "SNOW", "MOON"].map(symbol => {
      const link = [...document.querySelectorAll<HTMLElement>("[data-desktop-home] .lr2, [data-phone-home] .k-row")]
        .find(one => one.checkVisibility() && one.querySelector(".ticker, .lr-tk, .k-row-title")?.textContent?.startsWith(symbol))!;
      const box = link.getBoundingClientRect();
      const tile = link.querySelector(".k-tile")!.getBoundingClientRect();
      const ring = link.querySelector<SVGPathElement>(".lr-rsvg .tr");
      const stroke = ring ? parseFloat(getComputedStyle(ring).strokeWidth) * ring.getScreenCTM()!.a : 0;
      return { symbol, ringed: Boolean(ring), size: tile.width + stroke * 2, start: tile.left - stroke - box.left, over: tile.top - box.top, under: box.bottom - tile.bottom, after: link.querySelector(".k-row-main")!.getBoundingClientRect().left - tile.right - stroke };
    }));
    assert.deepEqual(squares.map(({ ringed }) => ringed), [false, true, true]);
    // The phone's pictures start where its tabs and buttons do.
    if (frame === "phone") {
      const tabs = (await page.getByRole("tablist").first().boundingBox())!.x;
      const picture = (await row("AUG").first().locator(".k-tile").first().boundingBox())!.x;
      assert.ok(Math.abs(picture - tabs) <= .5, `the picture starts at ${picture}px, the tabs at ${tabs}px`);
    }
    // A wide lane keeps one gap on all four sides of the picture (Jose, 2026-12-28). Focus has more over and under it.
    else for (const { symbol, start, over, after, ringed } of squares) {
      assert.ok(Math.abs(start - 12) <= 1 && Math.abs(after - 12) <= 1 && Math.abs(over - (density === "Focus" ? 18 : 12) - (ringed ? 2 : 0)) <= 1, `${symbol}: ${start}px before the picture, ${after}px after it, ${over}px over it`);
    }
    for (const { symbol, size, start, over, under } of squares) {
      assert.ok(Math.abs(size - squares[0]!.size) <= 1.5, `${symbol}: ${size}px, not ${squares[0]!.size}`);
      assert.ok(Math.abs(start - squares[0]!.start) <= 1, `${symbol} starts at ${start}px, not ${squares[0]!.start}`);
      assert.ok(Math.abs(over - under) <= 1, `${symbol}: ${over}px over the picture, ${under}px under it`);
    }
  });
}

test("phone: Trending follows Launches density, exposes held Sell and offers only supported windows", async t => {
  const { page, row, wallet } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  await row("MOON").first().waitFor();
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const coin = row("AUG").first();
  const sell = coin.getByRole("button", { name: "Sell August", exact: true });
  await sell.waitFor();
  const chart = coin.locator("[data-signals] svg.k-spark");
  await chart.waitFor();
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await page.locator("[data-trending]").evaluateAll(nodes => {
      const base = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return nodes.map(node => Math.round(node.getBoundingClientRect().height / base * 16));
    });
    assert.deepEqual([...new Set(dimensions)], [64]);
    const graph = (await chart.boundingBox())!;
    const press = (await sell.boundingBox())!;
    // Sell is painted 28px tall inside its 44px press area.
    assert.ok(graph.y + graph.height <= press.y + (press.height - 28) / 2, "the price line stands above Sell");
  }
  await sell.click();
  const menu = page.getByRole("menu", { name: "Sell August", exact: true });
  await menu.waitFor();
  assert.equal(await menu.getByRole("menuitem").count(), 4);
  await page.keyboard.press("Escape");
  assert.equal(wallet.requests().length, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("button[data-header-profile]:visible").click();
  await page.getByRole("menuitem", { name: "Display", exact: true }).click();
  await page.getByRole("radio", { name: "Focus", exact: true }).click();
  await page.keyboard.press("Escape");
  await chart.waitFor({ state: "hidden" });
  assert.equal((await coin.boundingBox())?.height, 88);
  const times = page.getByRole("radiogroup", { name: "Timeframe" });
  assert.equal(await times.getByRole("radio").count(), 5);
  // Your own coins have figures over an hour and a day, so the others keep their place and can't be picked.
  await page.getByRole("group", { name: "Filter Trending" }).getByRole("button", { name: /^Positions/ }).click();
  await times.getByRole("radio", { name: "1 minute, not with your own coins" }).waitFor();
  assert.deepEqual(await times.getByRole("radio", { disabled: false }).allTextContents(), ["1h", "24h"]);
  await page.getByRole("tabpanel", { name: "Positions" }).or(page.locator("[data-list-row]")).first().waitFor();
});

test("desktop: Top 10 opens on its own and remembers being hidden", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: false });
  await page.setViewportSize({ width: 1600, height: 900 });
  await row("MOON").first().waitFor();
  await live();
  const top = page.getByRole("button", { name: "Top 10", exact: true });
  const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
  const tape = page.getByRole("navigation", { name: "Recent buys" });
  const portfolio = page.locator('button[data-header-balance="ready"]:visible');
  await portfolio.locator(":scope > svg:visible").waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const reads: string[] = [];
  page.on("request", (request) => { if (request.url().includes("recent=buys")) reads.push(request.url()); });
  await rankings.getByRole("link").nth(9).waitFor();
  const start = await top.boundingBox();
  assert.deepEqual(await top.boundingBox(), start);
  const firstRank = await rankings.getByRole("link").first().boundingBox();
  assert.ok(firstRank && start && firstRank.y - start.y - start.height <= 16, "only the gutter separates the cards and toolbar");
  assert.equal(await page.getByRole("button", { name: /^(Pause|Play|Previous|Next) rankings$/ }).count(), 0);
  assert.equal(await tape.count(), 0);
  await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
  await top.click();
  await rankings.waitFor({ state: "detached" });
  await page.reload();
  await waitForDesktopToolbar(page);
  await top.waitFor();
  assert.equal(await top.getAttribute("aria-expanded"), "false");
  assert.equal(await tape.count(), 0);
  assert.equal(await rankings.count(), 0);
  await top.click();
  await rankings.getByRole("link").nth(9).waitFor();
  assert.equal(await tape.count(), 0);
  assert.deepEqual(reads, []);
  await top.click();
  await rankings.waitFor({ state: "detached" });
});

test("desktop: daily Top 10 drags and continues forward from #10 to #1", async t => {
  const { page, setReducedMotion } = await openHome(t, {
    frame: "desktop", reducedMotion: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ top: true, trendingWindow: "1m" })) },
  });
  const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
  const links = rankings.getByRole("link");
  await links.nth(9).waitFor({ timeout: 30_000 });
  await rankings.getByLabel(/^24h volume:/).first().waitFor();
  assert.deepEqual(await links.evaluateAll(items => items.map(item => item.firstElementChild?.textContent)),
    Array.from({ length: 10 }, (_, i) => "#" + (i + 1)));
  assert.doesNotMatch(await rankings.innerText(), /1m| buyers?| net/);
  // Check visible motion. Looping keeps the links in DOM order and repositions them.
  const first = links.first();
  const origin = (await first.boundingBox())!;
  const step = (await links.nth(1).boundingBox())!.x - origin.x;
  const x = origin.x + step * 1.5;
  const y = origin.y + origin.height / 2;
  const home = page.url();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + step * 0.6, y, { steps: 8 });
  await page.waitForFunction(({ node, left }) => Math.abs(node.getBoundingClientRect().left - left) < 1,
    { node: await first.elementHandle(), left: origin.x + step * 0.6 });
  const tenth = (await links.last().boundingBox())!;
  assert.ok(Math.abs((await first.boundingBox())!.x - tenth.x - step) < 2, "#10 and #1 are adjacent");
  await page.mouse.up();
  assert.equal(page.url(), home, "releasing a drag never opens a coin");
  assert.equal(await rankings.evaluate(node => node.matches(":focus-within")), false, "dragging leaves no focus hold");

  // Scroll more than a full lap in each direction without relying on the
  // exact distance a flick travels after release.
  for (const direction of [1, -1]) {
    const seen = new Set<string>();
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(direction * step / 2, 0);
      const visible = await rankings.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return Array.from(node.querySelectorAll("a")).filter(link => {
          const box = link.getBoundingClientRect();
          return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
        }).map(link => link.firstElementChild!.textContent!);
      });
      for (const rank of visible) seen.add(rank);
    }
    assert.equal(seen.size, 10, "wheel scrolling reaches every rank");
  }
  assert.equal(await links.count(), 10, "one focus target per coin across the seam");
  await page.mouse.move(1, 1);
  // Wait for inertia to settle under reduced motion before testing autoplay.
  const anchor = await first.elementHandle();
  await page.waitForFunction(async node => {
    const left = node.getBoundingClientRect().left;
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    return left === node.getBoundingClientRect().left;
  }, anchor);
  await setReducedMotion(false);
  const visibleLink = await rankings.evaluateHandle(node => {
    const bounds = node.getBoundingClientRect();
    return Array.from(node.querySelectorAll("a")).find(link => {
      const box = link.getBoundingClientRect();
      return box.left >= bounds.left && box.right <= bounds.right;
    })!;
  });
  const start = await visibleLink.evaluate(node => node.getBoundingClientRect().left);
  for (const advance of [8, 16]) {
    await page.waitForFunction(({ node, left }) => node.getBoundingClientRect().left < left,
      { node: visibleLink, left: start - advance }, { timeout: 1_500 });
  }
  await setReducedMotion(true);
});

test("desktop: the first Boosted click after scrolling opens the disclosure", async t => {
  const { page } = await openHome(t, { frame: "desktop", reducedMotion: true, cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ top: false })) } });
  await waitForDesktopToolbar(page);
  const coins = POPULATED.map((coin, i) => i === 1 ? { ...coin, promoted_until_ms: Date.now() + 60_000 } : coin);
  await page.route(/\/api\/social\/home(\?|$)/, route => route.fulfill({ json: homePage(coins) }));
  await page.getByRole("button", { name: "Top 10", exact: true }).click();
  const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
  const paid = rankings.getByRole("button", { name: /^Boosted, / });
  const before = (await paid.boundingBox())!;
  await rankings.hover();
  await page.mouse.wheel(48, 0);
  await page.waitForFunction(({ node, left }) => node.getBoundingClientRect().left < left - 10,
    { node: await paid.elementHandle(), left: before.x });
  // The wheel plugin still owns mouse presses until the gesture ends.
  await page.waitForFunction(node => !node.classList.contains("is-wheel-dragging"), await rankings.elementHandle());
  await paid.click();
  await page.getByText("Someone paid for this place", { exact: false }).waitFor();
});

// A distinct tick per view keeps the shared relay from coalescing a repeat after the stub resets.
for (const [frame, view, cap] of [["desktop", "list", 99], ["desktop", "grid", 98], ["phone", "list", 96], ["phone", "grid", 97]] as const) {
  test(`${frame} ${view}: a boosted coin holds second place in its Launches column, and keeps it once live`, async (t) => {
    const { page, row, live } = await openHome(t, { frame, reducedMotion: true, cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ view })) } });
    /** New's first coins, as they are read: row by row, left to right. */
    const order = async () => {
      const places = await Promise.all(["RAD", "QUILL", "HALO"].map(async (symbol) => ({ symbol, box: (await row(symbol).boundingBox())! })));
      return places.sort((a, b) => Math.round(a.box.y - b.box.y) || a.box.x - b.box.x).map(({ symbol }) => symbol);
    };
    await row("HALO").waitFor();
    assert.deepEqual(await order(), ["RAD", "QUILL", "HALO"]);

    await stub.boost("HALO");
    const [html] = await Promise.all([page.waitForResponse((response) => response.request().isNavigationRequest()).then((response) => response.text()),
      page.reload({ waitUntil: "domcontentloaded" })]);
    assert.deepEqual([...new Set(html.slice(html.indexOf("data-list-row=")).match(/>(?:RAD|QUILL|HALO)</g))], [">RAD<", ">HALO<", ">QUILL<"], "the first answer already has the place");
    await row("HALO").getByRole("button", { name: /^Boosted/ }).waitFor();
    assert.deepEqual(await order(), ["RAD", "HALO", "QUILL"]);
    await live({ scope: "home_lanes" });
    // The lane connects before its visible pools. Deliver the tick once this row is listening.
    await live({ scope: `pool:${poolOf(COINS.HALO!)}` });
    await stub.tick({ symbol: "HALO", cap: cap * 1_000 });
    await row("HALO").getByRole("link", { name: new RegExp(`market cap [$]${cap}K`, "i") }).first().waitFor();
    assert.deepEqual(await order(), ["RAD", "HALO", "QUILL"]);
    assert.equal(await page.getByRole("button", { name: /^Boosted/ }).filter({ visible: true }).count(), 1);
  });
}

test("phone: a boost that starts while the list is open marks its coin at once, and its place waits for New order", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  const above = async (one: string, other: string) => (await row(one).boundingBox())!.y < (await row(other).boundingBox())!.y;
  const waits = page.getByRole("button", { name: "New order" });
  await row("HALO").waitFor();
  assert.equal(await above("QUILL", "HALO"), true);
  assert.equal(await waits.count(), 0);

  await stub.boost("HALO");
  // The next board read brings it.
  await Promise.all([row("HALO").getByRole("button", { name: /^Boosted/ }).waitFor({ timeout: 40_000 }), waits.waitFor({ timeout: 40_000 })]);
  assert.equal(await above("QUILL", "HALO"), true, "no row moves by itself");
  await waits.tap();
  await waits.waitFor({ state: "detached" });
  assert.equal(await above("HALO", "QUILL"), true);
});

/** Home on the desktop with these columns picked, and what its head and rows say. */
async function openColumns(t: TestContext, prefs: Partial<AppHomePrefs>, { width = 1440, height = 900, ...options }: Partial<Parameters<typeof openHome>[1]> & Readonly<{ width?: number; height?: number }> = {}) {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true, cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify(prefs)) }, ...options });
  const { page } = home;
  await page.setViewportSize({ width, height });
  await waitForDesktopToolbar(page);
  const lanes = page.getByRole("tabpanel", { name: "Launches" });
  const layout = async (change: (panel: Locator) => Promise<void>) => {
    await page.getByRole("button", { name: "Layout", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Layout" });
    await change(panel);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
  };
  return {
    ...home, lanes,
    column: (name: string) => lanes.locator(".lane-col").filter({ has: page.getByRole("button", { name: `${name}, change this column` }) }),
    names: async () => (await lanes.getByRole("heading", { level: 3 }).allInnerTexts()).map((name) => name.trim()),
    /** Presses one line of the menu behind a column's name. */
    menu: async (name: string, item: string) => {
      await lanes.getByRole("button", { name: `${name}, change this column` }).click();
      await page.getByRole("menuitem", { name: item }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
    },
    add: async (name: string) => {
      await layout(async (panel) => panel.getByRole("switch", { name, exact: true }).click());
      await lanes.getByRole("button", { name: `${name}, change this column` }).waitFor();
    },
    /** What is changed behind the one Layout button. */
    layout,
  };
}

test("desktop: Live is one of the columns, and a reader's pointer holds its trades still", async (t) => {
  const { page, row, live, column, add, names } = await openColumns(t, {});
  await live();
  await add("Live");
  assert.deepEqual(await names(), ["New", "Bonding", "Graduated", "Live"]);
  const trades = column("Live");
  // Somebody they follow traded today, so it opens on Following.
  await trades.getByText("nova_k").first().waitFor();
  assert.deepEqual([...new Set(await trades.getByRole("listitem").locator("a").filter({ hasText: /^(rho|nova_k|sable|0x.*)$/ }).allInnerTexts())].sort(), ["nova_k", "rho", "sable"]);
  await trades.getByRole("radio", { name: "All" }).or(trades.getByRole("tab", { name: "All" })).first().click();
  await trades.getByText("0x66…6661").first().waitFor();

  // A trade lands on top, and the rows under a reader's pointer wait for it to leave.
  const newest = trades.getByRole("listitem").first();
  await newest.getByText("rho").waitFor();
  const before = (await row("HALO").boundingBox())!.y;
  await stub.emitTrade({ symbol: "HALO", side: "buy", sui: 37.5, usd: 120 });
  await newest.getByRole("link", { name: /bought \$120 of HALO, / }).waitFor();
  assert.equal((await row("HALO").boundingBox())!.y, before, "the coin's own row stays in its place");
  await newest.hover();
  await stub.emitTrade({ symbol: "PICO", side: "sell", sui: 10, usd: 32 });
  await page.waitForTimeout(400);
  assert.match(await newest.innerText(), /HALO/);
  await page.mouse.move(10, 10);
  await newest.getByRole("link", { name: /sold \$32 of PICO/ }).waitFor();
  await trades.getByRole("link", { name: /bought \$\d+ of \w+ at \$[\d.]+K market cap, / }).first().waitFor();

  // The column, on All, is how the next visit finds it.
  await page.reload();
  await waitForDesktopToolbar(page);
  await trades.getByText("0x66…6661").first().waitFor();
  assert.deepEqual(await names(), ["New", "Bonding", "Graduated", "Live"]);
});

test("desktop: a visitor's Live shows everybody's trades, and Following asks them to sign in", async (t) => {
  const { page, column, add } = await openColumns(t, {}, { signedIn: false });
  await add("Live");
  const trades = column("Live");
  await trades.getByRole("listitem").nth(7).waitFor();
  await trades.getByRole("radio", { name: "Following" }).or(trades.getByRole("tab", { name: "Following" })).first().click();
  await page.getByRole("heading", { name: "Join Blast" }).waitFor({ timeout: 30_000 });
});

test("desktop: up to six columns are added, moved and removed, and the next visit has them in that order", async (t) => {
  const { page, names, menu, add, layout } = await openColumns(t, {});
  const arrange = page.getByRole("radiogroup", { name: "Arrange" });
  await layout(async (panel) => {
    await panel.getByRole("switch", { name: "New", exact: true }).waitFor();
    assert.equal(await arrange.count(), 0, "three columns look the same however they stand");
  });
  for (const name of ["Positions", "Movers", "Most holders"]) await add(name);
  await layout(async (panel) => {
    await arrange.waitFor();
    for (const name of ["Live", "Following"]) assert.equal(await panel.getByRole("switch", { name, exact: true }).isDisabled(), true, `${name}: six is the most`);
    // Their order, with the keyboard as by dragging.
    await panel.getByRole("button", { name: /^Move Most holders, / }).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await eventually(async () => (await names()).at(-1) === "Movers", "Most holders has moved one place up");
    await page.keyboard.press("Alt+ArrowDown");
    await eventually(async () => (await names()).at(-1) === "Most holders", "and back");
  });
  await menu("Positions", "Move left");
  await menu("New", "Move right");
  await menu("Movers", "Remove column");
  const left = ["Bonding", "New", "Positions", "Graduated", "Most holders"];
  assert.deepEqual(await names(), left);
  await page.reload();
  await waitForDesktopToolbar(page);
  assert.deepEqual(await names(), left);
  await menu("Bonding", "Back to Blast’s columns");
  assert.deepEqual(await names(), ["New", "Bonding", "Graduated"]);
});

test("desktop: six columns stand in one row that scrolls, in two rows, or all side by side, and the choice is kept", async (t) => {
  const { page, lanes, column, layout } = await openColumns(t, { columns: SIX, top: false }, { width: 1470, height: 650 });
  const arrange = (name: string) => layout(async (panel) => panel.getByRole("radiogroup", { name: "Arrange" }).getByRole("radio", { name }).click());
  const boxes = () => lanes.locator(".lane-col").evaluateAll((all) => all.map((lane) => { const { x, y, right } = lane.parentElement!.getBoundingClientRect(); return { x, y, right }; }));
  const rowsOf = (all: Awaited<ReturnType<typeof boxes>>) => new Set(all.map(({ y }) => Math.round(y))).size;
  await column("New").locator("[data-list-row]").first().waitFor();

  const one = await boxes();
  assert.equal(rowsOf(one), 1);
  assert.ok(one.at(-1)!.right > 1470, "the last ones wait past the edge");
  await arrange("Two rows");
  await eventually(async () => rowsOf(await boxes()) === 2, "two rows");
  await arrange("Fit all");
  await eventually(async () => { const all = await boxes(); return rowsOf(all) === 1 && all.every(({ x, right }) => x >= 0 && right <= 1470); }, "all six on the screen");
  const cut = await lanes.locator("[data-list-row] b").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth + 1).map((name) => name.textContent));
  assert.deepEqual(cut, [], "no name is cut");
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight), "the page itself has nowhere to scroll");

  await page.reload();
  await waitForDesktopToolbar(page);
  await column("Movers").locator("[data-list-row]").first().waitFor();
  assert.ok((await boxes()).at(-1)!.right <= 1470, "still all in one row");
});

test("desktop: Back from a coin finds each column where it was left", async (t) => {
  const { page, lanes, column } = await openColumns(t, { columns: SIX, top: false }, { width: 1470, height: 650 });
  await column("Movers").locator("[data-list-row]").nth(6).waitFor();
  const places = () => page.locator("[data-scrolls]").evaluateAll((all) => all.map(({ scrollTop, scrollLeft }) => [Math.round(scrollTop), Math.round(scrollLeft)]));
  await lanes.locator("[data-scrolls=board]").evaluate((board) => { board.scrollLeft = board.scrollWidth; });
  await lanes.locator("[data-scrolls=new]").evaluate((lane) => { lane.scrollTop = 144; });
  await lanes.locator("[data-scrolls=movers]").evaluate((lane) => { lane.scrollTop = 216; });
  await page.waitForTimeout(300);
  const left = await places();
  assert.ok(left[0]![1]! > 300, "the last column is in view");
  assert.deepEqual([left[1]![0], left[6]![0]], [144, 216]);
  await column("Movers").locator("[data-list-row] a.lr2-lnk").nth(4).click({ position: { x: 85, y: 20 } });
  await page.waitForURL(/\/coin\//);
  await page.goBack({ waitUntil: "commit" });
  await eventually(async () => JSON.stringify(await places()) === JSON.stringify(left), async () => `${JSON.stringify(await places())} is not ${JSON.stringify(left)}`);
});

test("desktop: a column leaves out what its reader takes out, one press does the same in all, and it is kept", async (t) => {
  const { page, column } = await openColumns(t, { columns: ["new", "graduating", "movers"] }, { width: 1470 });
  const coin = (name: string) => column(name).locator("[data-list-row]").first();
  const facts = async (name: string) => { const row = coin(name); return {
    graph: await row.locator("[data-signals]").isVisible(), cap: /\$[\d.]+K/.test(await row.locator(".lr-end").innerText()), copy: await row.getByRole("button", { name: /^Copy/ }).first().isVisible(), buy: await row.getByRole("button", { name: /^Quick buy/ }).count() > 0,
  }; };
  await coin("Movers").waitFor();
  const all = { graph: true, cap: true, copy: true, buy: true };
  assert.deepEqual([await facts("New"), await facts("Movers")], [all, all]);

  await column("Movers").getByRole("button", { name: "What Movers shows" }).click();
  const part = (name: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  for (const name of ["Graph", "Copy and links", "Quick buy"]) await part(name).click();
  assert.equal(await part("Graph").getAttribute("aria-pressed"), "false");
  const less = { graph: false, cap: true, copy: false, buy: false };
  assert.deepEqual([await facts("New"), await facts("Movers")], [all, less], "the other columns keep theirs");
  await page.getByRole("button", { name: "Use for all columns" }).click();
  await page.keyboard.press("Escape");
  await eventually(async () => JSON.stringify(await facts("New")) === JSON.stringify(less), "New follows");
  await page.reload();
  await waitForDesktopToolbar(page);
  await coin("Movers").waitFor();
  assert.deepEqual([await facts("Bonding"), await facts("Movers")], [less, less]);

  // One of Blast's stages has them under its filters.
  await column("New").getByRole("button", { name: /filter/i }).first().click();
  for (const name of ["Graph", "Quick buy"]) await part(name).click();
  assert.deepEqual([await facts("New"), await facts("Movers")], [{ ...less, graph: true, buy: true }, less]);
});

/** Jose, 2026-12-31: "why cant you let the person pick what to see". */
test("desktop: Focus starts with one quiet line, its columns take the graph or leave the line out, and Standard keeps its own", async (t) => {
  const { page, column } = await openColumns(t, { focus: true, top: false, hidden: { new: ["cap"] } }, { width: 1470 });
  const coin = (name: string) => column(name).locator("[data-list-row]").first();
  const facts = async (name: string) => { const row = coin(name); return {
    graph: await row.locator("[data-signals]").isVisible(), line: await row.locator(".k-row-sub").isVisible(), cap: await row.locator(".lr-mc").isVisible(), copy: await drawn(row.getByRole("button", { name: /^Copy/, includeHidden: true }).first()), height: (await row.boundingBox())!.height,
  }; };
  await coin("New").waitFor();
  const start = { graph: false, line: true, cap: true, copy: false, height: 92 };
  assert.deepEqual([await facts("New"), await facts("Graduated")], [start, start]);
  // Copy and the links come back on the coin that is pointed at, and nothing in the row moves.
  const cap = await coin("New").locator(".lr-mc").boundingBox();
  await coin("New").hover();
  await eventually(() => drawn(coin("New").getByRole("button", { name: /^Copy/ }).first()), "Copy is there");
  assert.deepEqual(await coin("New").locator(".lr-mc").boundingBox(), cap);

  await column("New").getByRole("button", { name: /filter/i }).first().click();
  const part = (name: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  await part("Graph").click();
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  const wide = { ...start, graph: true, height: 104 };
  await eventually(async () => JSON.stringify(await facts("New")) === JSON.stringify(wide), async () => JSON.stringify(await facts("New")));
  assert.deepEqual(await facts("Graduated"), start, "the other columns keep theirs");
  await column("Graduated").getByRole("button", { name: /filter/i }).first().click();
  await part("Age and holders").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await waitForDesktopToolbar(page);
  await coin("New").waitFor();
  assert.deepEqual([await facts("New"), await facts("Graduated")], [wide, { ...start, line: false, height: 80 }]);

  await page.keyboard.press("d");
  await page.getByRole("radio", { name: "Standard", exact: true }).click();
  await page.keyboard.press("Escape");
  await eventually(async () => (await facts("New")).height === 72, "Standard is back");
  assert.deepEqual([await facts("New"), await facts("Graduated")], [{ graph: true, line: true, cap: false, copy: true, height: 72 }, { graph: true, line: true, cap: true, copy: true, height: 72 }]);
});

/** Astra on #1964: with six columns, and in Focus without a mouse, no key reached them. */
for (const [name, prefs, options] of [
  ["six narrow columns", { columns: SIX, layout: "fit", top: false }, {}],
  ["six narrow columns in Focus", { focus: true, columns: SIX, layout: "fit", top: false }, {}],
  ["Focus", { focus: true, top: false }, {}],
  ["Focus on a wide touch screen", { focus: true, top: false }, { frame: "phone" }],
] as const) {
  test(`desktop: the keyboard reaches Copy and the links in ${name}, and each is seen with its ring`, async (t) => {
    const { page, column } = await openColumns(t, prefs, { width: 1470, height: 650, ...options });
    const row = column("New").locator("[data-list-row], .k-qb").first();
    await row.waitFor();
    const controls = row.locator(".lr2-l1").locator("button, a");
    await alive(controls.first());
    const height = (await row.boundingBox())!.height;
    const coarse = "frame" in options;
    for (const control of [row.getByRole("button", { name: /^Copy/, includeHidden: true }), ...coarse ? [] : [row.locator("[data-links]")]]) assert.equal(await drawn(control.first()), false, "at rest the row is quiet");
    const at = () => row.evaluate((node) => {
      const active = document.activeElement!;
      if (!node.contains(active)) return null;
      let cut = false;
      for (let part: Element | null = active; part && part !== node; part = part.parentElement) cut ||= getComputedStyle(part).clipPath !== "none";
      const [box, room] = [active.getBoundingClientRect(), node.getBoundingClientRect()];
      const style = getComputedStyle(active);
      const ring = Number.parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none";
      return { name: active.getAttribute("aria-label") ?? "", seen: ring && !cut && box.width > 0 && box.left >= room.left && box.right <= room.right && box.top >= room.top && box.bottom <= room.bottom, height: room.height };
    });
    const walk = async (key: string) => {
      const names: string[] = [];
      for (let step = 0; step < 12; step += 1) {
        await page.keyboard.press(key);
        const stop = await at();
        if (!stop) break;
        assert.ok(stop.seen, `${stop.name} shows its ring`);
        assert.equal(stop.height, height, `${stop.name}: the row keeps its height`);
        names.push(stop.name);
      }
      return names;
    };
    await row.locator("a").first().focus();
    const there = await walk("Tab");
    for (const control of [...coarse ? [] : [/^Copy /], /^Links for | on X$/]) assert.ok(there.some((label) => control.test(label)), `${control} among ${there.join(", ")}`);
    const back = await walk("Shift+Tab");
    assert.deepEqual(back.slice(0, -1).filter((label) => !/^(Quick buy|Sell)/.test(label)).toReversed(), there.filter((label) => !/^(Quick buy|Sell)/.test(label)), "the same way back");
  });
}

/** Astra on #1964: a finger has no hover and no Tab, and on blast.fun it always had this button. */
for (const [name, prefs] of [
  ["six narrow columns", { columns: SIX, layout: "fit", top: false }],
  ["six narrow columns in Focus", { focus: true, columns: SIX, layout: "fit", top: false }],
  ["four columns in Focus", { focus: true, columns: SIX.slice(0, 4), layout: "fit", top: false }],
  ["Focus", { focus: true, top: false }],
] as const) {
  test(`desktop: on a touch screen a tap opens a coin's links in ${name}`, async (t) => {
    const { page, column } = await openColumns(t, prefs, { width: 1470, height: 650, frame: "phone" });
    const row = column("Graduated").locator("[data-list-row], .k-qb").filter({ has: page.locator("[data-links]") }).first();
    await row.waitFor();
    const links = row.getByRole("button", { name: /^Links for / });
    await alive(links);
    assert.equal(await drawn(links), true, "in sight at rest");
    const [box, room] = [(await links.boundingBox())!, (await row.boundingBox())!];
    assert.ok(box.width >= 44 && box.height >= 44, "a finger wide and tall");
    assert.ok(box.x >= room.x && box.x + box.width <= room.x + room.width && box.y >= room.y && box.y + box.height <= room.y + room.height, "within its row");
    await links.tap();
    await page.getByRole("dialog", { name: /^Links for / }).getByRole("button", { name: /^Copy / }).waitFor();
  });
}

/** Astra on the release: a coin without any links has no such button, so its Copy itself stays. */
for (const [name, prefs] of [
  ["six narrow columns", { columns: SIX, layout: "fit", top: false }],
  ["four columns in Focus", { focus: true, columns: SIX.slice(0, 4), layout: "fit", top: false }],
  ["Focus", { focus: true, top: false }],
] as const) {
  test(`desktop: on a touch screen a coin without links keeps its Copy in sight in ${name}`, async (t) => {
    const { page } = await openColumns(t, prefs, { width: 1470, height: 650, frame: "phone" });
    const row = page.locator(".lane-col .k-qb").filter({ hasNot: page.locator("[data-links]") }).first();
    await row.waitFor();
    const copy = row.getByRole("button", { name: /^Copy /, includeHidden: true });
    await alive(copy);
    assert.equal(await drawn(copy), true, "in sight at rest");
    const [box, room] = [(await copy.boundingBox())!, (await row.boundingBox())!];
    assert.ok(box.x >= room.x && box.x + box.width <= room.x + room.width && box.y >= room.y && box.y + box.height <= room.y + room.height, "within its row");
    const url = page.url();
    await copy.tap();
    await row.getByRole("button", { name: "Address copied" }).waitFor();
    assert.equal(page.url(), url, "and opens nothing");
  });
}

/** What the page's rows are before any of its code runs is what they stay. */
for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: the first paint leaves out what this screen's reader left out, and nothing the other's did`, async (t) => {
    const prefs = { top: false, hidden: { new: ["graph", "buy"] }, phoneHidden: { new: ["links"] } };
    const { page, context } = await openHome(t, { frame, signedIn: true, reducedMotion: true, autoTicker: false, cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify(prefs)) } });
    const rows = frame === "phone" ? "[data-phone-home] [data-list-row]" : ".lane-col .k-qb";
    const facts = (on: typeof page) => on.evaluate((selector) => {
      const row = [...document.querySelectorAll(selector)].find((node) => node.checkVisibility())!;
      const box = (part: string) => { const found = row.querySelector(part); return found?.checkVisibility() ? found.getBoundingClientRect().width > 0 : false; };
      return { hide: row.closest("[data-hide]")?.getAttribute("data-hide"), height: row.getBoundingClientRect().height, graph: box("[data-signals]"), copy: box('button[aria-label^="Copy"]') };
    }, rows);
    await page.locator(rows).first().waitFor();
    await alive(page.getByRole("tab", { name: "Trending", exact: true }));
    const running = await facts(page);
    assert.equal(running.hide, frame === "phone" ? "links" : "graph buy");

    const first = await context.newPage();
    await first.route(/\/_next\/.*\.js/, (route) => route.abort());
    await first.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await first.locator(rows).first().waitFor();
    assert.deepEqual(await facts(first), running);
    await first.close();
  });
}

/** Astra on #1964: the place of a Sell that had gone with Buy still took the tap meant for the coin. */
test("phone: with Buy hidden, a tap where Sell stood opens the coin", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true, autoTicker: false });
  const sell = row("MOON").getByRole("button", { name: "Sell Paper Moon", exact: true });
  await sell.waitFor();
  await page.getByRole("button", { name: /^New filters/ }).tap();
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Quick buy", exact: true }).tap();
  await page.getByRole("button", { name: "Apply", exact: true }).tap();
  await row("MOON").locator(".m-qb").waitFor({ state: "detached" });
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const place = (await row("MOON").boundingBox())!;
  const hit = await page.evaluate(({ x, y, width, height }) => {
    const misses = [];
    for (let left = x + width * .4; left < x + width - 4; left += 8) for (const top of [y + 6, y + height / 2, y + height - 6]) {
      const found = document.elementFromPoint(left, top);
      if (!found?.closest("a[href], button")) misses.push(`${found?.className} at ${Math.round(left - x)}`);
    }
    return misses;
  }, place);
  assert.deepEqual(hit, [], "everything right of the name opens the coin");
  await page.touchscreen.tap(place.x + place.width - 40, place.y + place.height - 14);
  await page.waitForURL(/\/coin\//);
});

test("phone: what a list shows is picked in its Filters, for one list or all, and it is kept", async (t) => {
  const { page } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true, cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ focus: true })) } });
  const first = () => page.locator("[data-list-row]:not([inert] *):visible").first();
  const facts = async () => { const row = first(); return {
    graph: await row.locator("[data-signals]").isVisible(), line: await row.locator(".k-row-sub").isVisible(), copy: await row.getByRole("button", { name: /^Copy/ }).first().isVisible(), buy: await row.getByRole("button", { name: /^(Quick buy|Buy)/ }).count() > 0, height: Math.round((await row.boundingBox())!.height),
  }; };
  const is = (want: Awaited<ReturnType<typeof facts>>, why: string) => eventually(async () => JSON.stringify(await facts()) === JSON.stringify(want), async () => `${why}: ${JSON.stringify(await facts())}`);
  await first().waitFor();
  await is({ graph: false, line: true, copy: false, buy: true, height: 88 }, "Focus starts with one quiet line");
  await page.getByRole("button", { name: /^New filters/ }).tap();
  const part = (name: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  await part("Graph").waitFor();
  for (const name of ["Graph", "Market cap", "24h change", "Age and holders", "Copy and links", "Quick buy"]) assert.ok((await part(name).boundingBox())!.height >= 44, `${name} is a finger tall`);
  for (const name of ["Graph", "Quick buy"]) await part(name).tap();
  await page.getByRole("button", { name: "Use for all lists" }).tap();
  await page.getByRole("button", { name: "Apply", exact: true }).tap();
  const own = { graph: true, line: true, copy: false, buy: false, height: 96 };
  await is(own, "New shows the graph and no Buy");
  await page.reload();
  await first().waitFor();
  await is(own, "kept");
  await page.getByRole("tab", { name: "Trending", exact: true }).tap();
  await page.locator("[data-trending]:visible").first().waitFor();
  await is(own, "Trending follows");
  // Its change goes as far back as the reader picked.
  for (const [time, name] of [["1 hour", "1h change"], ["24 hours", "24h change"]] as const) {
    await page.getByRole("radiogroup", { name: "Timeframe" }).getByRole("radio", { name: time, exact: true }).tap();
    await page.getByRole("button", { name: "Filters", exact: true }).tap();
    await part(name).waitFor();
    await page.getByRole("button", { name: "Apply", exact: true }).tap();
    await part(name).waitFor({ state: "detached" });
  }
  // The grid's cards have none of these parts.
  await page.getByRole("tab", { name: "Launches", exact: true }).tap();
  await page.getByRole("radio", { name: "Show as grid" }).tap();
  await page.getByRole("button", { name: /^New filters/ }).tap();
  await page.getByRole("button", { name: "Apply", exact: true }).waitFor();
  assert.equal(await page.getByRole("group", { name: "Show" }).count(), 0);
});

test("desktop: with the keyboard a column is changed, moved and removed, and the focus stays on the board", async (t) => {
  const { page, lanes, names } = await openColumns(t, {});
  const press = async (name: string, item: string, role: "menuitem" | "menuitemradio" = "menuitem") => {
    await lanes.getByRole("button", { name: `${name}, change this column` }).press("Enter");
    await page.getByRole(role, { name: item, exact: true }).press("Enter");
    await page.getByRole("menu").waitFor({ state: "detached" });
  };
  const focused = (name: string) => eventually(() => page.evaluate((label) => document.activeElement?.getAttribute("aria-label") === label, `${name}, change this column`), async () => `the focus is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}, not ${name}`);
  await press("Bonding", "Movers", "menuitemradio");
  await focused("Movers");
  await press("Movers", "Move left");
  await focused("Movers");
  assert.deepEqual(await names(), ["Movers", "New", "Graduated"]);
  await press("Movers", "Remove column");
  await focused("New");
  await press("Graduated", "Remove column");
  await focused("New");
  await press("New", "Back to Blast’s columns");
  await focused("New");
});

test("desktop: a column moved along the row comes into view, and the page stays where it is", async (t) => {
  const { page, lanes, column } = await openColumns(t, { columns: SIX, top: false }, { width: 1470, height: 650 });
  const seen = (name: string) => column(name).evaluate((lane) => { const { x, right } = lane.getBoundingClientRect(); return x >= 0 && right <= innerWidth; });
  assert.equal(await seen("Positions"), false);
  await lanes.getByRole("button", { name: "Graduated, change this column" }).press("Enter");
  await page.getByRole("menuitem", { name: "Move right" }).press("Enter");
  await eventually(() => seen("Graduated"), "the moved column is on the screen");
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("desktop: one or two columns take the whole width between them", async (t) => {
  const { lanes, menu } = await openColumns(t, { columns: ["new", "movers"], top: false }, { width: 1470, height: 650 });
  const share = () => lanes.locator("[data-scrolls=board]").evaluate((board) => [...board.children].map((lane) => Math.round(lane.getBoundingClientRect().width / board.clientWidth * 100)));
  assert.deepEqual(await share(), [50, 50]);
  await menu("Movers", "Remove column");
  await eventually(async () => String(await share()) === "100", "one column over the whole width");
});

test("desktop: in Live the trader's link is 24px high and the coin's covers its line, and no text is under 12px", async (t) => {
  const { column } = await openColumns(t, { columns: ["live"], top: false }, { width: 1470, height: 650 });
  const line = column("Live").getByRole("listitem").first();
  await line.locator("a").nth(2).waitFor();
  const { links, text, height } = await line.evaluate((row) => ({
    height: row.getBoundingClientRect().height,
    links: [...row.querySelectorAll("a")].map((link) => Math.max(link.getBoundingClientRect().height, Number.parseFloat(getComputedStyle(link, "::after").height) || 0)),
    text: [...row.querySelectorAll("*")].filter((part) => [...part.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())).map((part) => Number.parseFloat(getComputedStyle(part).fontSize)),
  }));
  assert.equal(links.length, 3, "the picture, the trader and the coin");
  assert.ok(links.every((high) => high >= 24) && links[2]! >= height - 1, `${links} in a line of ${height}`);
  assert.ok(Math.min(...text) >= 12, `${text}`);
});

test("desktop: a list that did not load says so in its column, beside Retry", async (t) => {
  const { page, add, column } = await openColumns(t, {});
  let down = true;
  await page.route((url) => url.pathname.startsWith("/api/") && /trending/.test(url.href), (route) => down ? route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } }) : route.fallback());
  await add("Movers");
  await column("Movers").getByText("Movers did not load").waitFor({ timeout: 30_000 });
  down = false;
  await column("Movers").getByRole("button", { name: "Retry Movers" }).click();
  await column("Movers").locator("[data-list-row]").first().waitFor();
});

for (const frame of ["desktop", "phone"] as const) {
  /** Jose, 2027-01-01: everything on Home has to add value, and a plus on every coin does not. */
  test(`${frame}: no row offers to follow its coin, and the coin's page does`, async (t) => {
    const { page, row } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const sent: string[] = [];
    await page.route((url) => url.pathname.startsWith("/api/social/me/watchlist/") && url.pathname.includes("moon"), async (route) => {
      sent.push(route.request().method());
      await route.fulfill({ status: 204 });
    });
    if (frame === "desktop") await waitForDesktopToolbar(page);
    const follow = page.locator("[data-list-row], .k-qb").getByRole("button", { name: /^(Follow|Unfollow) |followed coins/ });
    await row("MOON").waitFor();
    assert.equal(await follow.count(), 0, "Launches");
    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    await page.getByRole("tabpanel", { name: "Trending" }).locator("[data-list-row]").first().waitFor();
    assert.equal(await follow.count(), 0, "Trending");

    await page.getByRole("tabpanel", { name: "Trending" }).locator("[data-list-row]").filter({ hasText: "MOON" }).getByRole("link").first().click();
    const plus = page.getByRole("button", { name: "Follow $MOON", exact: true }).first();
    await plus.click();
    await page.getByRole("button", { name: "Unfollow $MOON" }).first().waitFor();
    assert.deepEqual(sent, ["PUT"]);
  });
}

test("desktop: a column's name puts another list there, which is kept until Blast's columns come back", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForDesktopToolbar(page);
  const lanes = page.getByRole("tabpanel", { name: "Launches" });
  const names = async () => (await lanes.getByRole("heading", { level: 3 }).allInnerTexts()).map((name) => name.trim());
  const pick = async (from: string, to: string) => {
    await lanes.getByRole("button", { name: `${from}, change this column` }).click();
    await page.getByRole("menuitemradio", { name: to }).click();
    await lanes.getByRole("button", { name: `${to}, change this column` }).waitFor();
  };
  /** Each row of the column at `at`, top to bottom. */
  const rows = (at: number) => lanes.locator(".lane-col").nth(at).locator("[data-list-row]");

  assert.deepEqual(await names(), ["New", "Bonding", "Graduated"]);
  await pick("Bonding", "Movers");
  await rows(1).nth(2).waitFor();
  const moves = (await rows(1).allInnerTexts()).map((text) => Number(/\+([\d,.]+)%/.exec(text)?.[1]?.replace(",", "")));
  assert.ok(moves.length > 2 && moves.every((move) => move > 0), `only coins that rose: ${moves}`);
  assert.deepEqual(moves, moves.toSorted((a, b) => b - a));

  await pick("Graduated", "Positions");
  await rows(2).getByText("AUG", { exact: true }).first().waitFor();
  await pick("New", "Most holders");
  await rows(0).nth(2).waitFor();
  await page.reload();
  await waitForDesktopToolbar(page);
  await rows(0).nth(2).waitFor();
  assert.deepEqual(await names(), ["Most holders", "Movers", "Positions"]);

  // A list that is already on the board trades places instead of showing twice.
  await pick("Most holders", "Positions");
  assert.deepEqual(await names(), ["Positions", "Movers", "Most holders"]);

  // Where one column fits, the switch offers the picked ones.
  await page.setViewportSize({ width: 800, height: 900 });
  await lanes.getByRole("radiogroup", { name: "Lane" }).or(lanes.getByRole("tablist", { name: "Lane" })).getByText("Movers").click();
  await rows(1).first().waitFor();
  assert.equal(await rows(0).first().isVisible(), false);

  await page.setViewportSize({ width: 1440, height: 900 });
  await lanes.getByRole("button", { name: "Movers, change this column" }).click();
  await page.getByRole("menuitem", { name: "Back to Blast’s columns" }).click();
  await lanes.getByRole("button", { name: "New, change this column" }).waitFor();
  assert.deepEqual(await names(), ["New", "Bonding", "Graduated"]);
  await page.reload();
  await waitForDesktopToolbar(page);
  assert.deepEqual(await names(), ["New", "Bonding", "Graduated"]);
});

test("desktop: a visitor's Following column asks them to sign in and can be changed back", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: false, reducedMotion: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForDesktopToolbar(page);
  await page.getByRole("button", { name: "New, change this column" }).click();
  await page.getByRole("menuitemradio", { name: "Following" }).click();
  await page.getByRole("tabpanel", { name: "Launches" }).getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Join Blast" }).waitFor({ timeout: 30_000 });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Positions shows what each coin is worth and the gain, the most valuable first`, async (t) => {
    const { page, row } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    if (frame === "desktop") await waitForDesktopToolbar(page);
    const positions = page.getByRole("button", { name: /^Positions/ }).first();
    if (frame === "phone") await page.getByRole("radio", { name: "Graduated" }).or(page.getByRole("tab", { name: "Graduated" })).first().click();
    assert.match(await row("AUG").innerText(), /\$148K/);
    // Jose could not tell it was on: it has a line round it.
    const edge = () => positions.evaluate((node) => getComputedStyle(node).boxShadow);
    const ink = () => positions.evaluate((node) => { const probe = node.appendChild(document.createElement("i")); probe.style.color = "var(--ink-2)"; const { color } = getComputedStyle(probe); probe.remove(); return color; });
    await positions.click();
    await eventually(async () => (await edge()).startsWith(await ink()), edge);
    const aug = page.locator("[data-list-row]").filter({ hasText: "AUG" }).first();
    // A figure that rolled reads as one line for each digit that moved.
    const figures = async (held: typeof aug) => (await held.innerText()).replace(/\s/g, "");
    await eventually(async () => (await figures(aug)).includes("$44.40\u2212$5.60"), () => aug.innerText());
    assert.doesNotMatch(await aug.innerText(), /\$148K/);
    if (frame === "desktop") assert.equal(await page.getByText("Worth \u00b7 Gain", { exact: true }).count(), 3);

    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    await page.getByRole("group", { name: "Filter Trending" }).getByRole("button", { name: /^Positions/ }).click();
    const rows = page.locator("[data-list-row]:visible");
    await eventually(async () => (await rows.count()) === 3, "the three held coins");
    assert.deepEqual((await rows.allInnerTexts()).map((text) => /AUG|SNOW|MOON/.exec(text)?.[0]), ["AUG", "SNOW", "MOON"]);
    assert.match(await figures(rows.first()), /\$44\.40.*\u2212\$5\.60/);
    // The gain is since they bought, whatever the timeframe.
    await page.getByRole("radiogroup", { name: "Timeframe" }).getByRole("radio", { name: "1 hour" }).click();
    await page.getByRole("radio", { name: "1 hour", checked: true }).waitFor();
    await eventually(async () => /\$44\.40.*\u2212\$5\.60/.test(await figures(rows.first())), "the same gain over an hour");
    if (frame === "desktop") for (const name of ["Worth", "Gain"]) await page.locator("[role=columnheader]", { hasText: new RegExp(`${name}$`) }).waitFor();
  });
}
