import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";

import { eventually, openHome, showNewCoin, waitForDesktopToolbar, stub } from "../lib/home.ts";

for (const view of ["list", "grid"] as const) {
  test(`desktop ${view}: only the hovered coin stays put while arrivals and trades stay live`, async (t) => {
    const home = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
    const { page } = home;
    const moon = home.row("MOON");
    await moon.waitFor();
    await home.live();
    await waitForDesktopToolbar(page);
    assert.equal(await page.getByRole("button", { name: /^(Pause|Resume) ranking$/ }).count(), 0);
    await waitForDesktopToolbar(page);
    if (view === "grid") {
      await page.getByRole("radio", { name: "Grid" }).click();
      await page.locator(".gc:visible").first().waitFor();
    }
    const index = () => moon.evaluate(node => {
      const row = node.closest("[data-list-row]")!;
      return Array.from(row.parentElement!.children).indexOf(row);
    });
    await moon.hover();
    const start = await index();
    const before = await moon.boundingBox();
    assert.ok(before);
    await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
    await page.getByRole("link", { name: /Comet/ }).first().waitFor();
    await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
    if (view === "list") await moon.locator('[data-side="buy"]').first().waitFor();
    assert.equal(await index(), start);
    const after = await moon.boundingBox();
    assert.ok(after && Math.abs(after.y - before.y) < 1 && Math.abs(after.x - before.x) < 1);
    await page.mouse.move(700, 10);
    await page.waitForFunction(({ key, expected }) => {
      const row = Array.from(document.querySelectorAll<HTMLElement>("[data-list-row]")).find(el => el.dataset.listRow === key);
      return row && Array.from(row.parentElement!.children).indexOf(row) === expected;
    }, { key: await moon.evaluate(el => el.closest<HTMLElement>("[data-list-row]")!.dataset.listRow), expected: start + 1 });
  });
}

test("desktop grid: a taller first row cannot shift the card under the pointer", async (t) => {
  const home = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: false });
  const { page } = home;
  await home.row("MOON").waitFor();
  await home.live();
  await waitForDesktopToolbar(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("radio", { name: "Grid" }).click();
  const target = page.locator(".gc:visible").nth(5);
  await target.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await target.hover({ position: { x: 90, y: 30 } });
  const key = await target.getAttribute("data-list-row");
  const before = await target.boundingBox();
  assert.ok(before);
  await stub.addCoin({ lane: "new", symbol: "SUPERCYCLECOMMUNITYTOKEN2026SUIX", name: "Global Community" });
  await page.getByRole("link", { name: /Global Community/ }).first().waitFor();
  await target.evaluate(async el => {
    await Promise.allSettled(Array.from(el.parentElement!.children).flatMap(row => row.getAnimations().map(anim => anim.finished)));
  });
  const after = await target.boundingBox();
  assert.equal(await target.getAttribute("data-list-row"), key);
  assert.ok(after && Math.abs(after.y - before.y) < 1 && Math.abs(after.x - before.x) < 1);
  assert.ok(await target.evaluate(node => node.matches(":hover")));
});

test("desktop: entering a moving row holds its current visual position", async (t) => {
  const home = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: false });
  const { page } = home;
  const moon = home.row("MOON");
  await moon.waitFor();
  await home.live();
  await waitForDesktopToolbar(page);
  await page.mouse.move(700, 10);
  // Slow the real rank animation so the pointer reliably enters during it.
  await moon.evaluate(node => {
    const row = node.closest<HTMLElement>("[data-list-row]")!;
    const animate = row.animate.bind(row);
    row.animate = (frames, options) => {
      const animation = animate(frames, options);
      animation.currentTime = 50;
      animation.playbackRate = 0.001;
      return animation;
    };
  });
  await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
  await page.getByRole("link", { name: /Comet/ }).first().waitFor();
  const before = await moon.boundingBox();
  assert.ok(before);
  assert.ok(await moon.evaluate(node => node.closest("[data-list-row]")!.getAnimations().length > 0));
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLElement>("[data-list-row]:hover")).some(row => !!row.style.translate));
  await moon.evaluate(node => {
    for (const animation of node.closest("[data-list-row]")!.getAnimations()) animation.finish();
  });
  const after = await moon.boundingBox();
  assert.ok(after && Math.abs(before.y - after.y) < 1);
  assert.ok(await moon.evaluate(node => node.matches(":hover")));
});

test("phone: new coins wait behind a pill, so no Buy moves to another coin under the thumb", async (t) => {
  const home = await openHome(t, { frame: "phone", autoTicker: false, reducedMotion: true });
  const { page } = home;
  const moon = home.row("MOON");
  await moon.waitFor();
  await home.live();
  assert.equal(await page.getByRole("button", { name: /^(Pause|Resume) ranking$/ }).count(), 0);
  const before = await moon.boundingBox();
  assert.ok(before);
  await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
  await page.getByRole("button", { name: "1 new coin", exact: true }).waitFor();
  await stub.addCoin({ lane: "new", symbol: "EMBERS", name: "Embers" });
  const pill = page.getByRole("button", { name: "2 new coins", exact: true });
  await pill.waitFor();
  // Near the thumb, over the lane switch: the first coins stay whole.
  const pressed = await pill.boundingBox();
  const lanes = await page.getByRole("radiogroup", { name: "Launch stage" }).boundingBox();
  assert.ok(pressed && lanes && pressed.y + pressed.height < lanes.y && lanes.y - pressed.y < 48);
  const comet = page.getByRole("link", { name: /Comet/ }).first();
  assert.equal(await comet.count(), 0);
  assert.deepEqual(await moon.boundingBox(), before);
  // The held row stays live.
  await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
  await moon.locator('[data-side="buy"]').first().waitFor();
  assert.deepEqual(await moon.boundingBox(), before);
  // A notice stands over the pill, never on it.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("blocked")); });
  await page.getByRole("button", { name: /^Copy .* address$/ }).filter({ visible: true }).first().click();
  const toast = page.locator("[data-sonner-toast]");
  await toast.waitFor();
  await eventually(async () => {
    const notice = await toast.boundingBox();
    const button = await pill.boundingBox();
    return !!notice && !!button && notice.y + notice.height <= button.y;
  }, "the notice clears the pill");
  await pill.click();
  await comet.waitFor();
  await pill.waitFor({ state: "detached" });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a filter that is on stands over its list and one press turns it off`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    if (frame === "desktop") await waitForDesktopToolbar(page);
    const asked: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.searchParams.has("new_age_minutes")) asked.push(url.search);
    });
    const on = (list: string) => page.getByRole("tabpanel", { name: list }).getByRole("group", { name: "Filters that are on" });
    await page.getByRole("button", { name: frame === "phone" ? /^New filters/ : /^Filters for New/ }).click();
    const laneFilters = page.getByRole("dialog", { name: /Filters/ });
    const picks = frame === "phone" ? [["Launched within", "24h"], ["Volume 24h min", "$1K"], ["Liquidity min", "$500"]] : [["Launched within", "24h"], ["Volume 24h", "$1K+"], ["Liquidity", "$500+"]];
    for (const [group, chip] of picks) await laneFilters.getByLabel(group!, { exact: true }).getByText(chip!, { exact: true }).click();
    await page.keyboard.press("Escape");
    const lane = on(frame === "phone" ? "New" : "Launches").filter({ visible: true });
    for (const label of ["Under 24h old", "Vol 24h $1K+", "Liq $500+"]) await lane.getByRole("button", { name: `${label}, turn off` }).waitFor();
    await eventually(async () => asked.some((query) => /new_min_volume=1000/.test(query) && /new_min_liquidity=500/.test(query) && /new_age_minutes=1440/.test(query)), "the server filters by all three");
    await lane.getByRole("button", { name: "Vol 24h $1K+, turn off" }).click();
    await lane.getByRole("button", { name: "Vol 24h $1K+, turn off" }).waitFor({ state: "detached" });
    await lane.getByRole("button", { name: "Liq $500+, turn off" }).waitFor();

    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    const panel = frame === "phone" ? page.locator("[data-home-filters]") : page.getByRole("tabpanel", { name: "Trending" });
    const rows = page.getByRole("tabpanel", { name: "Trending" }).locator("[data-list-row]");
    await rows.first().waitFor();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const filters = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Filters", exact: true }) });
    await filters.getByRole("group", { name: "Liquidity" }).getByLabel("Min", { exact: true }).fill("50K");
    await page.keyboard.press("Escape");
    await eventually(async () => await rows.count() === 1, "only the coin with a pool that deep");
    await panel.getByRole("button", { name: "Liq $50K+, turn off" }).click();
    await eventually(async () => await rows.count() > 1, "every coin is back");
  });
}

test("phone: filters contain focus and keep an invalid range editable", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await row("MOON").waitFor();
  const trigger = page.getByRole("button", { name: /^New filters/i });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Filters" });
  await dialog.locator(":focus").waitFor();
  for (const key of ["Shift+Tab", "Tab", "Tab"]) {
    await page.keyboard.press(key);
    await dialog.locator(":focus").waitFor();
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches(".hm-flt"));
  await trigger.press("Enter");
  await dialog.locator(":focus").waitFor();
  const max = dialog.getByLabel("Max", { exact: true });
  await dialog.getByLabel("Min", { exact: true }).fill("100K");
  await max.fill("10K");
  await dialog.getByRole("button", { name: "Apply" }).click();
  assert.equal(await dialog.getByRole("alert").innerText(), "Max must be at least $100K");
  assert.ok(await max.evaluate(el => el === document.activeElement));
  await max.fill("200K");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches(".hm-flt"));
});

test("desktop: launch filters align with the toolbar and reject an inverted range", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  await waitForDesktopToolbar(page);
  const toolbar = page.locator(".hm-lhd:visible");
  const height = await toolbar.locator(".hm-tabs").evaluate(el => el.getBoundingClientRect().height);
  const filters = toolbar.getByRole("group", { name: "Filter launches" });
  for (const name of ["Following", "Positions"]) {
    const button = filters.getByRole("button", { name, exact: true });
    assert.equal(await button.evaluate(el => el.getBoundingClientRect().height), height);
  }
  await page.getByRole("button", { name: "Filters for New" }).click();
  const dialog = page.getByRole("dialog", { name: "Filters for New" });
  await dialog.getByLabel("Market cap at least, dollars").fill("100K");
  const max = dialog.getByLabel("Market cap at most, dollars");
  await max.fill("10K");
  assert.equal(await dialog.getByRole("alert").innerText(), "Max must be at least $100K");
  await max.fill("200K");
  await dialog.getByRole("alert").waitFor({ state: "detached" });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home keeps full launch symbols clear of figures and actions`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, autoTicker: false, reducedMotion: true });
    const { page } = home;
    await home.row("MOON").waitFor();
    await home.live();
    const tickerFor = (symbol: string) => page.locator(".lr2-l1 > b, .lr-l1 > .lr-tk").filter({ hasText: symbol, visible: true }).first();
    const short = "LIME";
    const longest = "SUPERCYCLECOMMUNITYTOKEN2026SUIX";
    for (const symbol of [short, "MOONWHALES", longest]) {
      await stub.addCoin({ lane: "new", symbol, name: "Global Community", cap: 123400 });
      await showNewCoin(page, tickerFor(symbol));
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const width of frame === "phone" ? [407, 390, 320] : [1414, 1210, 768]) {
      await page.setViewportSize({ width, height: 844 });
      for (const symbol of [short, "MOONWHALES", longest]) {
        const size = await tickerFor(symbol).evaluate((ticker) => {
          const row = ticker.closest(".k-row")!;
          const figures = row.querySelector(".lr-end")!.getBoundingClientRect();
          const buy = row.closest(".m-qbw")?.querySelector(".m-qb")?.getBoundingClientRect();
          return {
            clipped: ticker.scrollHeight > ticker.clientHeight || ticker.scrollWidth > ticker.clientWidth + 1,
            lines: Math.round(ticker.clientHeight / parseFloat(getComputedStyle(ticker).lineHeight)),
            overlaps: ticker.getBoundingClientRect().right > figures.left ||
              !!(buy && buy.left < figures.right && buy.top < figures.bottom && buy.bottom > figures.top),
          };
        });
        assert.ok(!size.clipped && !size.overlaps, `${symbol} at ${width}px must be fully readable: ${JSON.stringify(size)}`);
        assert.ok(size.lines <= (symbol === short ? 1 : symbol === longest ? 3 : 2), `${symbol} wraps to ${size.lines} lines at ${width}px`);
      }
    }
  });
}

test("desktop grid: long symbols stay complete without a lone trailing letter", async (t) => {
  const home = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
  const { page } = home;
  await home.row("MOON").waitFor();
  await home.live();
  await page.setViewportSize({ width: 1440, height: 900 });
  const symbol = "SUPERCYCLECOMMUNITYTOKEN2026SUIX";
  await stub.addCoin({ lane: "new", symbol, name: "Global Community" });
  await page.getByRole("radio", { name: "Grid" }).click();
  const ticker = page.locator(".gc .ticker").filter({ hasText: symbol }).first();
  await ticker.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const lines = await ticker.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return Array.from(range.getClientRects(), rect => rect.width);
  });
  assert.ok(lines.length <= 2 && lines.every(width => width >= lines[0]! / 2), JSON.stringify(lines));
});

test("desktop: enlarged text keeps Home tabs and controls inside the toolbar", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await home.row("MOON").waitFor();
  const { page } = home;
  await waitForDesktopToolbar(page);
  await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
  for (const width of [1414, 1054, 768]) {
    await page.setViewportSize({ width, height: 900 });
    const outside = await page.locator(".hm-lhd:visible").evaluate((toolbar) => {
      const bounds = toolbar.getBoundingClientRect();
      return Array.from(toolbar.querySelectorAll("button")).filter(button => {
        const rect = button.getBoundingClientRect();
        return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
      }).map(button => button.getAttribute("aria-label") ?? button.textContent);
    });
    assert.deepEqual(outside, [], `toolbar at ${width}px`);
    // The stable scrollbar gutter can narrow the root box even before the page scrolls.
    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - Math.round(root.getBoundingClientRect().width);
    });
    assert.ok(overflow <= 0, `horizontal overflow of ${overflow}px at ${width}px`);
  }
});

for (const frame of ["desktop", "phone"] as const) {
  test(frame + " spends a live launch exactly once and keeps the Quick Buy target still", async t => {
    const home = await openHome(t, { frame, reducedMotion: false, autoTicker: false });
    const { page } = home;
    await home.row("MOON").waitFor();
    await home.live({ scope: "home:new" });
    if (frame === "desktop") {
      await home.live({ scope: "home:graduating" });
      await home.live({ scope: "home:graduated" });
    }
    await home.live();
    // A launch from before the page follows its lanes never glows, and the socket can be fresh sooner than that.
    if (frame === "phone") await page.locator('[data-phone-home][data-feed-live="true"]').waitFor();
    const bursts = page.locator('.blast-energy[data-cue="spawn"]');
    assert.equal(await bursts.count(), 0);
    await page.evaluate(() => {
      document.addEventListener("blast-spawn", () => {
        const root = document.documentElement;
        root.dataset.bursts = String(Number(root.dataset.bursts ?? 0) + 1);
      }, true);
    });
    const buy = home.buyButton("MOON");
    if (frame === "desktop") {
      await home.row("MOON").hover();
      await buy.hover();
    }
    const before = await buy.boundingBox();
    await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
    await showNewCoin(page, page.getByRole("link", { name: /Comet/ }).first());
    await page.locator('html[data-bursts="1"]').waitFor({ state: "attached", timeout: 5000 });
    await bursts.waitFor({ state: "detached" });
    if (frame === "desktop") {
      const after = await buy.boundingBox();
      assert.ok(before && after && Math.abs(before.x - after.x) < 1 && Math.abs(before.y - after.y) < 1);
      await page.getByRole("radio", { name: "Grid" }).click();
      await page.locator(".gc:visible").first().waitFor();
    } else {
      await page.getByRole("radio", { name: "Show as grid" }).click();
      await page.locator(".lg-cw:visible").first().waitFor();
    }
    const count = () => page.locator("html").getAttribute("data-bursts");
    assert.equal(await count(), "1");
    await stub.addCoin({ lane: "new", symbol: "ORBIT", name: "Orbit" });
    await showNewCoin(page, page.getByRole("link", { name: /Orbit/ }).first());
    await page.locator('html[data-bursts="2"]').waitFor({ state: "attached", timeout: 5000 });
    if (frame === "desktop") await page.getByRole("radio", { name: "List" }).click();
    else await page.getByRole("radio", { name: "Show as list" }).click();
    await home.row("MOON").waitFor();
    assert.equal(await count(), "2");
  });
}

/** Where a row's own animation takes it from, as `translate` in its first frame; null while it only fades or stays. */
const travelOf = (page: Page) => page.evaluate(() => {
  const glow = document.querySelector('.blast-energy[data-cue="graduation"]');
  const moves = glow?.parentElement?.getAnimations().flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes()) ?? [];
  const from = moves.find((frame) => frame.zIndex === "3")?.translate;
  return typeof from === "string" ? from.split(" ").map(Number.parseFloat) : null;
});

for (const reducedMotion of [false, true]) {
  test(`desktop: a graduate ${reducedMotion ? "appears in Graduated without moving under Reduce Motion" : "travels in gold from Bonding to Graduated"}`, async (t) => {
    const home = await openHome(t, { frame: "desktop", reducedMotion, autoTicker: false });
    const { page } = home;
    await home.row("STONE").waitFor();
    for (const scope of ["home:new", "home:graduating", "home:graduated"] as const) await home.live({ scope });
    await home.live();
    const glow = page.locator('[data-list-lane="graduated"] > .blast-energy[data-cue="graduation"]');
    const seen = glow.waitFor({ state: "attached", timeout: 10_000 }).then(() => travelOf(page));
    await stub.graduate("STONE");
    const from = await seen;
    if (reducedMotion) assert.equal(from, null, "nothing travels");
    else assert.ok(from && from[0]! < -100, `it comes from the column on its left, not from ${from?.join(" ")}`);
    await glow.waitFor({ state: "detached" });
    const lanes = await page.locator("[data-list-lane]:visible", { hasText: "STONE" }).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-list-lane")));
    assert.deepEqual(lanes, ["graduated"]);
  });
}

/** Graduates STONE and stops it where it first lies over another coin's Buy: which, and where that is. */
async function stopOverBuy(page: Page) {
  await page.evaluate(() => {
    const play = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args) {
      const animation = play.apply(this, args);
      const frames = args[0] as Keyframe[];
      if (this.classList.contains("blast-energy")) animation.pause();
      if (Array.isArray(frames) && frames[0]?.zIndex === 3) {
        animation.pause();
        Object.assign(window, { crossing: { animation, row: this } });
      }
      return animation;
    };
  });
  await stub.graduate("STONE");
  const over = await page.waitForFunction(() => {
    const { crossing } = window as unknown as { crossing?: { animation: Animation; row: Element } };
    if (!crossing) return null;
    for (let ms = 0; ms < 1000; ms += 20) {
      crossing.animation.currentTime = ms;
      const box = crossing.row.getBoundingClientRect();
      for (const buy of document.querySelectorAll('[data-list-lane="graduating"] [data-quick-buy]')) {
        const { left, top, width, height } = buy.getBoundingClientRect();
        const [x, y] = [left + width / 2, top + height / 2];
        if (x > box.left && x < box.right && y > box.top && y < box.bottom) return { x, y, name: buy.getAttribute("aria-label")! };
      }
    }
    return null;
  });
  return (await over.jsonValue())!;
}

for (const pointer of ["mouse", "touch"] as const) {
  test(`desktop: a ${pointer} press on a crossing graduate buys nothing, and the coin under it can be bought once it has passed`, async (t) => {
    const home = await openHome(t, { frame: "desktop", signedIn: true, autoTicker: false });
    const { page } = home;
    await home.row("STONE").waitFor();
    for (const scope of ["home:new", "home:graduating", "home:graduated"] as const) await home.live({ scope });
    await home.live();
    const cdp = await page.context().newCDPSession(page);
    const down = async (x: number, y: number) => {
      if (pointer === "touch") return void await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await page.mouse.move(x, y);
      await page.mouse.down();
    };
    const up = () => pointer === "mouse" ? page.mouse.up() : cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const { x, y, name } = await stopOverBuy(page);
    await page.evaluate(() => {
      Object.assign(window, { pressed: [] });
      document.addEventListener("click", ({ target }) => {
        (window as unknown as { pressed: unknown[] }).pressed.push((target as Element).closest("[data-quick-buy]")?.getAttribute("aria-label"));
      }, { capture: true });
    });
    const pressed = () => page.evaluate(() => (window as unknown as { pressed: unknown[] }).pressed);
    await down(x, y);
    await up();
    await down(x, y);
    await page.evaluate(() => (window as unknown as { crossing: { animation: Animation } }).crossing.animation.finish());
    await up();
    assert.deepEqual(await pressed(), [], `neither reaches ${name}, also when the graduate moves on before the press ends`);
    await down(x, y);
    await up();
    await eventually(async () => (await pressed()).length > 0, `a press on ${name}`);
    assert.deepEqual(await pressed(), [name]);
  });
}

test("phone: a graduation lights the Graduated button and moves no row", async (t) => {
  const home = await openHome(t, { frame: "phone", reducedMotion: false, autoTicker: false });
  const { page } = home;
  await home.row("MOON").waitFor();
  await home.live({ scope: "home:new" });
  await home.live({ scope: "home:graduating" });
  await page.locator('[data-phone-home][data-feed-live="true"]').waitFor();
  const before = await home.row("MOON").boundingBox();
  const light = page.locator('[data-lane-sign="graduated"] .blast-lane-light');
  const lit = light.waitFor({ state: "attached", timeout: 10_000 });
  await stub.graduate("STONE");
  await lit;
  assert.deepEqual(await home.row("MOON").boundingBox(), before);
  await light.waitFor({ state: "detached" });
});

test("desktop: the reader picks Trending's columns and their order, and Reset brings Blast's back", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, autoTicker: false });
  const { page } = home;
  // A window with no room for Price, so the first press has a column to add.
  await page.setViewportSize({ width: 1400, height: 900 });
  await waitForDesktopToolbar(page);
  await page.getByRole("tab", { name: "Trending" }).first().click();
  await page.locator("[data-list-row]").first().waitFor();
  const shown = () => page.locator("[data-column]").evaluateAll((heads) => heads.filter((head) => (head as HTMLElement).offsetParent).map((head) => (head as HTMLElement).dataset.column));
  const blast = await shown();
  assert.ok(blast.includes("tx") && !blast.includes("price"), blast.join(" "));
  const button = page.getByRole("button", { name: /^Columns/ });
  await button.click();
  assert.equal(await page.getByRole("switch", { name: "Trades" }).getAttribute("aria-checked"), "true", "the switches start from what the table shows");
  assert.equal(await page.getByRole("switch", { name: "Price" }).getAttribute("aria-checked"), "false");
  await page.getByRole("switch", { name: "Trades" }).click();
  await page.getByRole("switch", { name: "Price" }).click();
  await page.getByRole("button", { name: "Move Volume, position 5 of 12" }).focus();
  for (let at = 4; at > 0; at--) {
    await page.keyboard.press("Alt+ArrowUp");
    await page.getByRole("button", { name: `Move Volume, position ${at} of 12` }).waitFor();
  }
  // The order is the reader's; how many of them stand is the window's, and Price takes more room than Trades did.
  const order = ["vol", ...blast.filter((column) => column !== "vol" && column !== "tx")];
  order.splice(order.indexOf("hold") + 1, 0, "price");
  await eventually(async () => { const now = await shown(); return now.includes("price") && now[0] === "vol" && now.join() === order.filter((column) => now.includes(column)).join(); }, async () => `${order} not ${await shown()}`);
  const own = await shown();
  const texts = await page.locator("[data-list-row] [role=row]").first().getByRole("cell").allTextContents();
  assert.match(texts[2], /^\$/, "a row's figures follow the heads");
  await page.reload();
  await page.locator("[data-list-row]").first().waitFor();
  assert.deepEqual(await shown(), own, "kept on this device");
  await waitForDesktopToolbar(page);
  await button.click();
  await page.getByRole("button", { name: "Reset" }).last().click();
  await eventually(async () => (await shown()).join() === blast.join(), "Blast's columns");
});
