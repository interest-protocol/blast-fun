import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_HOME_PREFS_COOKIE } from "../../src/components/social/app-home/app-home-model.ts";

import { page as homePage, POPULATED } from "../../test/fixtures/workspace/home-tabs-fixtures.ts";
import { openHome, stub, waitForDesktopToolbar } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home keeps one row height per mode, remembers Focus and loads Top 10 on demand`, async (t) => {
    const { page, row, live } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
    const check = async (expected: number) => {
      for (const width of frame === "phone" ? [320, 390] : [1054, 1280, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await row("MOON").waitFor();
        await page.locator(`[data-density="${expected === 72 ? "standard" : "focus"}"]`).waitFor({ state: "attached" });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        // A streamed fallback can detach on reload. Collect the entire sample in one frame.
        const sample = await page.waitForFunction(({ phone, height }) => {
          const selector = phone ? "[data-phone-home] [data-list-row]" : ".lane-col .k-qb";
          const heights = [...document.querySelectorAll(selector)].slice(0, 6).map((item) => item.getBoundingClientRect().height);
          return heights[0] === height ? heights : null;
        }, { phone: frame === "phone", height: expected });
        const heights = await sample.jsonValue();
        assert.ok(heights);
        assert.ok(heights.length >= 3, `missing rows at ${width}px`);
        assert.deepEqual([...new Set(heights)], [expected], `row heights at ${width}px`);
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
    await check(72);
    assert.equal(await rankings.count(), 0);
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
    await check(64);
    await page.reload();
    await live({ scope: "home_lanes" });
    await check(64);
    const toggle = page.getByRole("button", { name: "Top 10", exact: true });
    if (frame === "phone") {
      assert.equal(await toggle.count(), 0);
      assert.equal(await rankings.count(), 0);
      return;
    }
    await waitForDesktopToolbar(page);
    await page.evaluate(() => window.scrollTo(0, 340));
    await toggle.click();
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
  const risk = page.locator("div:has(> [data-level])").first();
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
  await page.getByRole("navigation", { name: "Top 10 trending coins" }).getByRole("link").first().waitFor();
  assert.deepEqual(await tab.boundingBox(), position);
  for (const name of ["Trending", "Theses", "Launches"]) {
    await page.getByRole("tab", { name: new RegExp(name) }).click();
    assert.equal((await tab.boundingBox())?.y, position?.y);
  }
});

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
    assert.deepEqual([...new Set(dimensions)], [72]);
    const graph = (await chart.boundingBox())!;
    assert.ok(graph.x + graph.width <= (await sell.boundingBox())!.x);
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
  assert.equal((await coin.boundingBox())?.height, 64);
  const times = page.getByRole("radiogroup", { name: "Timeframe" });
  assert.equal(await times.getByRole("radio").count(), 5);
  await page.getByRole("button", { name: /My coins/ }).first().click();
  await times.getByRole("radio", { name: "1 minute", exact: true }).waitFor({ state: "detached" });
  assert.deepEqual(await times.getByRole("radio").allTextContents(), ["1h", "24h"]);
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
  const start = await top.boundingBox();
  await top.click();
  await rankings.getByRole("link").nth(9).waitFor();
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
  const { page } = await openHome(t, { frame: "desktop", reducedMotion: true });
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

for (const [frame, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"], ["phone", "grid"]] as const) {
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
    assert.deepEqual([...new Set(html.slice(html.indexOf("<main")).match(/>(?:RAD|QUILL|HALO)</g))], [">RAD<", ">HALO<", ">QUILL<"], "the first answer already has the place");
    await row("HALO").getByRole("button", { name: /^Boosted/ }).waitFor();
    assert.deepEqual(await order(), ["RAD", "HALO", "QUILL"]);
    await live({ scope: "home_lanes" });
    await stub.tick({ symbol: "HALO", cap: 99_000 });
    await row("HALO").getByRole("link", { name: /market cap \$99K/i }).first().waitFor();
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
