/**
 * The phone Home screen (390 px): one test per control the phone owner wires. Reads the stub does not
 * serve yet (Trending's Home read, the trade quote, the unread count) are answered in the page with
 * `page.route`; everything else is the stub's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Locator, Page, Request } from "playwright-core";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { APP_HOME_PREFS_COOKIE } from "../../src/components/social/app-home/app-home-model.ts";
import { page as homePage, POPULATED } from "../../test/fixtures/workspace/home-tabs-fixtures.ts";
import { assertLaunchRowLayout } from "../../test/fixtures/phone-coin-row.ts";
import { eventually, openHome, passDoubleTap, stub, VIEWER } from "../lib/home.ts";
import { COINS, launchIdOf } from "../stub/board.ts";

const lanePill = (page: Page) => page.getByRole("radiogroup", { name: "Launch stage" });
const lane = (page: Page, name: "New" | "Bonding" | "Graduated") => lanePill(page).getByRole("radio", { name: new RegExp(`^${name}`) });

async function checkedLane(page: Page): Promise<string> {
  const checked = lanePill(page).locator('[role="radio"][aria-checked="true"]');
  await checked.waitFor();
  return (await checked.getAttribute("aria-label")) ?? "";
}

/** Waits for the pill to show this lane (a pick or a swipe settles over a few frames). */
async function laneBecomes(page: Page, name: string) {
  await lanePill(page).locator(`[role="radio"][aria-checked="true"][aria-label="${name}"]`).waitFor({ timeout: 5_000 });
}

/** A short lane's pager ends just above the lane pill, and gives the page nothing to scroll. */
async function assertFillsScreen(page: Page, what: string) {
  const [gap, scroll] = await page.evaluate(() => [
    document.querySelector("[data-phone-home] .m-sub")!.getBoundingClientRect().top - document.querySelector(".ln-pg")!.getBoundingClientRect().bottom,
    document.documentElement.scrollHeight - window.innerHeight,
  ]);
  assert.ok(gap! >= 0 && gap! <= 48, `${what}: the pager ends ${gap}px above the pill`);
  assert.ok(scroll! <= 0, `${what}: the page scrolls ${scroll}px`);
}

/** The Home read's window: the read leaves out its default, 24 hours. */
const windowOf = (query: URLSearchParams | undefined) => query && (query.get("window") ?? "24h");

/** Answers Trending's Home read with the fixture coins; returns every query string it was asked with. */
async function answerTrending(page: Page, total = POPULATED.length): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = [];
  const brook = coreCoin(listedType("BROOK"))!;
  const coins = POPULATED.map(coin => coin.symbol === "SUI"
    ? { ...coin, coin_type: brook.coinType, symbol: brook.symbol, name: brook.name } : coin);
  await page.route(/\/api\/social\/home(\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query);
    return route.fulfill({ json: { ...homePage(query.get("community_only") === "1" ? coins.filter(coin => coin.coin_type !== brook.coinType) : coins), window: windowOf(query), total, pages: Math.ceil(total / 10) } });
  });
  return asked;
}

/**
 * A finger dragging across the screen: raw touch points, so Chrome scrolls whichever way the drag goes
 * (headless Chrome's synthesized scroll gesture does not move the nested horizontal pager).
 */
async function swipe(page: Page, x: number, y: number, dx: number, dy: number) {
  const cdp = await page.context().newCDPSession(page);
  const steps = 12;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("phone: Home ignores old lane cookies and remembers a newly chosen lane", async (t) => {
  const remembered = encodeURIComponent(JSON.stringify({ lane: "graduated", laneChosen: true, view: "list" }));
  const home = await openHome(t, { frame: "phone", cookies: { "blast.appHome.v1": remembered } });
  await home.row("MOON").waitFor();
  assert.equal(await checkedLane(home.page), "New");

  await lane(home.page, "Graduated").click();
  await laneBecomes(home.page, "Graduated");
  await home.page.reload({ waitUntil: "domcontentloaded" });
  await home.row("AUG").waitFor();
  assert.equal(await checkedLane(home.page), "Graduated");
});

async function checkTradeBeside(row: Locator, follow: Locator, name: string, adjacent: "first" | "sell") {
  const action = row.getByRole("button", { name: adjacent === "first" ? /^First buy:/ : /^Sell / });
  const bounds = await action.boundingBox();
  const target = await follow.boundingBox();
  assert.ok(bounds && target && (bounds.x + bounds.width <= target.x || target.x + target.width <= bounds.x),
    "The trade action stays clear of Copy and Follow");
  await action.tap({ trial: true });
  const publication = row.locator(".coinPostQuantumLink");
  if (await publication.isVisible()) await publication.tap({ trial: true });
  const ticker = row.locator(".ticker");
  assert.ok(await ticker.evaluate(el => el.clientWidth > 0), "The ticker remains visible");
  if (name === "Held Moon" || name === "Pending Moon") {
    assert.ok(await ticker.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "MOON fits beside the controls");
  }
}

/** Copy and Follow each keep their whole 44px. Follow stands alone on a phone of 320px or less, in a first buy's row and beside the quantum mark. */
async function checkRowTargets(page: Page, name: string, { adjacent, copies = true, widths = [320, 390, 430] }: Readonly<{ adjacent?: "first" | "sell"; copies?: boolean; widths?: readonly number[] }> = {}) {
  const copy = page.getByRole("button", { name: `Copy ${name} address` }).filter({ visible: true }).first();
  // Copy is told from its neighbours by the coin's name, which its row holds at every width.
  const row = page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: `Copy ${name} address`, includeHidden: true }) }).first();
  const follow = row.getByRole("button", { name: /^Follow / });
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await row.scrollIntoViewIfNeeded();
    const both = copies && width > 320;
    assert.equal(await copy.isVisible(), both);
    for (const control of both ? [copy, follow] : [follow]) {
      const reachable = await control.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const offsets = [-21.5, 0, 21.5];
        return offsets.every(dx => offsets.every(dy => node.contains(document.elementFromPoint(
          rect.left + rect.width / 2 + dx, rect.top + rect.height / 2 + dy,
        ))));
      });
      assert.ok(reachable, `${width}px: all four edges and corners belong to ${await control.getAttribute("aria-label")}`);
    }
    if (adjacent) await checkTradeBeside(row, follow, name, adjacent);
  }
  if (!copies) return;
  const start = page.url();
  await page.evaluate(() => {
    delete document.body.dataset.copiedAddress;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => { document.body.dataset.copiedAddress = value; },
    } });
  });
  await copy.tap({ position: { x: 2, y: 2 } });
  await page.locator("body[data-copied-address]").waitFor();
  assert.ok(await page.locator("body").getAttribute("data-copied-address"));
  assert.equal(page.url(), start);
}

test("phone: the full address target copies without opening the underlying coin", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await row("MOON").waitFor();
  // The narrowest folded phones too: Follow is there at every width.
  await checkRowTargets(page, "Radial", { widths: [280, 320, 390, 430] });
});

test("phone: the full address target stays clear of First buy, publication and Sell", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "/dev/ui/frame/phone-coin-row-copy", reducedMotion: true });
  await checkRowTargets(page, "Radial", { adjacent: "first", copies: false });
  await checkRowTargets(page, "Paper Moon", { adjacent: "first", copies: false });
  await checkRowTargets(page, "Ember", { adjacent: "sell" });
  await checkRowTargets(page, "Pending Moon", { copies: false });
  await checkRowTargets(page, "Held Moon", { adjacent: "sell", copies: false });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const title = (name: string) => page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: `Copy ${name} address`, includeHidden: true }) })
      .locator(".ticker, button[aria-label^=Follow], .coinPostQuantumLink")
      .evaluateAll(items => items.map(item => [item.getBoundingClientRect().x, item.getBoundingClientRect().width]));
    assert.deepEqual(await title("Pending Moon"), await title("Held Moon"), `Sell keeps the title in place at ${width}px`);
  }
});

test("phone: publication links, Sell and long presets keep the same two-line launch row", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "/dev/ui/frame/phone-coin-row-states", reducedMotion: true });
  await assertLaunchRowLayout(page);
});

test("phone: loading a holding keeps the coin details and Buy in place", async t => {
  const identity = Promise.withResolvers<void>();
  t.after(() => identity.resolve());
  const { page, row, live } = await openHome(t, { frame: "phone", signedIn: true, holdWalletIdentity: identity.promise, autoTicker: false });
  await live({ scope: "home_lanes" });
  const moon = row("MOON");
  const sell = page.getByRole("button", { name: "Sell Paper Moon", exact: true });
  const geometry = () => moon.locator('[data-part="age"], [data-part="age"] + [data-part], .m-qb')
    .evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  await moon.locator('[data-part="age"]').waitFor();
  assert.equal(await sell.isVisible(), false);
  const pending = await geometry();
  assert.equal(pending.length, 3);
  identity.resolve();
  await sell.waitFor();
  assert.deepEqual(await geometry(), pending);
});

test("phone: the holder count fits a narrow row and updates without resizing", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "phone", autoTicker: false, reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 844 });
  const coin = row("PICO");
  await coin.waitFor();
  assert.ok(await coin.locator('[title*=" holders"]').first().evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize) >= 12));
  for (const ticker of ["PICO", "MOON"]) {
    const size = await row(ticker).locator(".lr-l1 .lr-tk").evaluate((node) => {
      const tickerText = document.createRange();
      tickerText.selectNode(node.firstChild!);
      const row = node.closest(".k-row")!;
      return {
        available: node.getBoundingClientRect().width, text: tickerText.getBoundingClientRect().width,
        layout: Array.from(row.children).map((child) => `${child.className}: ${child.getBoundingClientRect().width}px`),
      };
    });
    assert.ok(size.text <= size.available, `${ticker} needs ${size.text}px and has ${size.available}px (${size.layout.join(", ")})`);
  }
  await live();
  await page.getByRole("tab", { name: /^Trending/ }).click();
  await coin.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const geometry = () => coin.evaluate(node => ({
    height: node.clientHeight,
    figures: node.querySelector(".lr-end")!.getBoundingClientRect().x,
    buy: node.querySelector(".m-qb")!.getBoundingClientRect().y,
  }));
  const before = await geometry();

  await stub.tick({ symbol: "PICO", capPct: 0, holders: 0 });
  await coin.locator('[title*=" holders"]').waitFor({ state: "detached" });
  assert.deepEqual(await geometry(), before);
  await stub.tick({ symbol: "PICO", capPct: 0, holders: 1200 });
  await coin.getByRole("link", { name: /\b1,200 holders\b/ }).waitFor();
  // Beside an age the count shares its place with the volume and takes turns with it, so it may be the one waiting.
  const digits = coin.locator('[title*=" holders"] > span[aria-hidden]').first();
  assert.equal(await digits.textContent(), "1,200");
  assert.deepEqual(await geometry(), before);
  const number = await digits.boundingBox();
  const figures = await coin.locator(".lr-end").boundingBox();
  // Trending puts holders below the cap. A side-by-side row needs horizontal clearance.
  assert.ok(number && figures && (number.y >= figures.y + figures.height || number.x + number.width <= figures.x));
});

test("phone: touch-dragging the market cap handles filters the Launches lane", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await row("MOON").waitFor();
  await row("QUILL").waitFor();

  const filters = page.getByRole("button", { name: /^New filters/i });
  await filters.tap();
  const cap = page.getByRole("group", { name: "Market cap", exact: true });
  await cap.waitFor();
  const boxes = await cap.getByRole("slider").evaluateAll((inputs) =>
    inputs.map((input) => {
      const { x, y, width, height } = input.parentElement!.getBoundingClientRect();
      return { x, y, width, height };
    }));
  const [left, right] = boxes.map((box) => box.x + box.width / 2);
  const y = boxes[0].y + boxes[0].height / 2;
  assert.ok(boxes.every((box) => box.width >= 44 && box.height >= 44));
  await swipe(page, left, y, (right - left) * 0.22, 0);
  await swipe(page, right, y, (right - left) * -0.75, 0);
  await page.getByRole("button", { name: "Apply", exact: true }).tap();
  await cap.waitFor({ state: "hidden" });
  await row("MOON").waitFor({ state: "hidden" });
  await row("QUILL").waitFor({ state: "hidden" });
  await row("RAD").waitFor();

  await filters.tap();
  await page.getByRole("button", { name: "Reset", exact: true }).tap();
  await row("MOON").waitFor();
  await row("QUILL").waitFor();
});

test("phone: a jump to a brook launch row keeps the same coin under the tap", async (t) => {
  const { page } = await openHome(t, { frame: "phone", autoTicker: false, reducedMotion: true });
  // Start with a full lane so the scroll test does not depend on live rank updates.
  for (const symbol of ["LIME", "COMET", "MINT"]) await stub.addCoin({ lane: "new", symbol });
  await page.reload({ waitUntil: "domcontentloaded" });
  const link = page.locator('[data-phone-home] [data-list-lane="new"] a[href^="/coin/"]').nth(15);
  await link.waitFor();
  for (const width of [390, 407]) {
    await page.setViewportSize({ width, height: 844 });
    const stable = await link.evaluate(async (coin) => {
      window.scrollTo({ top: 0, behavior: "instant" });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      coin.scrollIntoView({ block: "center", behavior: "instant" });
      const { left, top } = coin.getBoundingClientRect();
      // Playwright's tap would scroll the target back into view and hide a jump.
      for (let frame = 0; frame < 5; frame++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (!coin.contains(document.elementFromPoint(left + 26, top + 30))) return false;
      }
      return true;
    });
    assert.ok(stable, `row 16 moved away from the tap at ${width}px`);
  }
});

test("phone: only the selected launch stage sets the scroll height in list and grid", async (t) => {
  const prefs = { phone: { graduated: { rows: { mcMin: "150000" } } } };
  const { page, row } = await openHome(t, {
    frame: "phone",
    reducedMotion: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify(prefs)) },
  });
  const pager = page.locator(".ln-pg");
  await row("MOON").waitFor();
  for (const view of ["list", "grid"]) {
    if (view === "grid") await page.getByRole("radio", { name: "Show as grid" }).tap();
    const tall = await pager.evaluate((el) => el.clientHeight);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await lane(page, "Graduated").tap();
    await laneBecomes(page, "Graduated");
    await row("FJORD").waitFor();
    const short = await pager.getByRole("tabpanel", { name: "Graduated" }).evaluate((el) => el.clientHeight);
    assert.ok(short > 0 && short < tall, `${view} has a shorter Graduated stage`);
    await assertFillsScreen(page, `${view} with one coin`);
    await lane(page, "New").tap();
    await laneBecomes(page, "New");
    assert.equal(await pager.evaluate((el) => el.clientHeight), tall, `${view} restores the full New stage`);
  }
});

test("phone: a swipe in the empty space under a short lane changes the lane; a drag down there does not", async (t) => {
  const prefs = { phone: { graduated: { rows: { mcMin: "150000" } }, graduating: { rows: { mcMin: "999000000" } } } };
  const { page, row } = await openHome(t, { frame: "phone", cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify(prefs)) } });
  await row("MOON").waitFor();
  /** The middle of what is left of the pager under its last row. */
  const empty = async () => {
    const pager = (await page.locator(".ln-pg").boundingBox())!;
    const last = await page.locator(".ln-pg > :not([inert]) :is([data-list-row], [data-empty-state])").last().boundingBox();
    const top = last!.y + last!.height;
    assert.ok(pager.y + pager.height - top > 100, "there is room under the lane to swipe in");
    return { x: pager.x + pager.width / 2, y: (top + pager.y + pager.height) / 2 };
  };
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await lane(page, "Graduated").tap();
    await laneBecomes(page, "Graduated");
    await row("FJORD").waitFor();
    await assertFillsScreen(page, `one coin at ${width}px`);
    const one = await empty();
    await swipe(page, one.x, one.y, 0, -80);
    await page.waitForTimeout(400);
    assert.equal(await checkedLane(page), "Graduated", "a drag up or down keeps the lane");
    await swipe(page, one.x, one.y, width * 0.7, 0);
    await laneBecomes(page, "Bonding");
    await page.getByText("No coins fit these filters").waitFor();
    await assertFillsScreen(page, `no coin at ${width}px`);
    const none = await empty();
    await swipe(page, none.x, none.y, width * 0.7, 0);
    await laneBecomes(page, "New");
  }
});

test("phone: every lane's word sits in the middle of its thumb, and every control shares one fill", async (t) => {
  const { page } = await openHome(t, { frame: "phone", reducedMotion: true });
  for (const name of ["New", "Bonding", "Graduated"] as const) {
    await lane(page, name).tap();
    await laneBecomes(page, name);
    const thumb = (await lanePill(page).locator(".mn-lthumb").boundingBox())!;
    const word = (await lane(page, name).getByText(name, { exact: true }).boundingBox())!;
    const pill = (await page.locator(".m-sub").boundingBox())!;
    assert.ok(Math.abs(thumb.y + thumb.height / 2 - (word.y + word.height / 2)) < 0.6, `${name} is centred down`);
    assert.ok(Math.abs(thumb.x + thumb.width / 2 - (word.x + word.width / 2)) < 0.6, `${name} is centred across`);
    assert.ok(Math.abs(thumb.y - pill.y - (pill.y + pill.height - thumb.y - thumb.height)) < 0.6, `${name}'s thumb has even padding`);
  }
  for (const [palette, theme, contrast] of [
    ["blast", "dark", "no-preference"], ["bitcoin", "light", "no-preference"], ["ethereum", "light", "more"],
  ] as const) {
    await page.emulateMedia({ contrast });
    const [rest, chosen, words] = await page.evaluate(async ([palette, theme]) => {
      const root = document.querySelector<HTMLElement>("[data-blast-ui][data-applied-palette]")!;
      root.dataset.appliedPalette = palette;
      root.dataset.theme = theme;
      const fades = document.getAnimations().filter((animation) => animation instanceof CSSTransition);
      await Promise.allSettled(fades.map((animation) => animation.finished));
      const fill = (selector: string) => getComputedStyle(document.querySelector(`[data-phone-home] ${selector}`)!).backgroundColor;
      return [
        [".m-sub", "[data-shell-tabbar]", '[aria-label="View"]'].map(fill),
        [".mn-lthumb", '[data-shell-tabbar] [aria-current="page"]', '[aria-label="View"] > .k-thumb'].map(fill),
        ['[aria-label="Filter launches"] [aria-label="Positions"]', '[aria-label="Filter launches"] [aria-label="Following"]'].map(fill),
      ];
    }, [palette, theme]);
    assert.equal(new Set(rest).size, 1, `${palette}: ${rest!.join(", ")}`);
    assert.equal(new Set(chosen).size, 1, `${palette} chosen: ${chosen!.join(", ")}`);
    assert.deepEqual(words, ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"], `${palette}: a filter that is off is plain words`);
  }
  for (const name of ["Show as list", "Show as grid"]) {
    const target = (await page.getByRole("radio", { name }).boundingBox())!;
    assert.ok(target.width >= 44 && target.height >= 44, `${name} is a 44px target`);
  }
});

test("phone: a Buy hidden behind the bottom fade cannot be pressed", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone" });
  await row("MOON").waitFor();
  const pressed = await page.evaluate(() => {
    const pill = document.querySelector("[data-phone-home] .m-sub")!.getBoundingClientRect();
    const bar = document.querySelector("[data-phone-home] [data-shell-tabbar]")!.getBoundingClientRect();
    if (bar.height === 0) throw new Error("the tab bar is not drawn");
    return [(pill.bottom + bar.top) / 2, (bar.bottom + innerHeight) / 2].map((y) =>
      Array.from({ length: Math.floor(innerWidth / 8) }, (_, n) => document.elementFromPoint(n * 8, y))
        .some((hit) => Boolean(hit?.closest("[data-list-row]"))));
  });
  assert.deepEqual(pressed, [false, false]);
});

test("phone: the server renders rows only for the saved phone lane, then both swipe neighbors become available", async (t) => {
  const { page } = await openHome(t, {
    frame: "phone",
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ lane: "graduating" })) },
  });
  await laneBecomes(page, "Bonding");
  const response = await page.request.get("/");
  assert.equal(response.status(), 200);
  const lanes = await page.evaluate((html) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...new Set(Array.from(doc.querySelectorAll("[data-phone-home] [data-list-lane]"), el => el.getAttribute("data-list-lane")))];
  }, await response.text());
  assert.deepEqual(lanes, ["graduating"]);
  for (const column of ["new", "graduating", "graduated"]) {
    await page.locator(`[data-phone-home] [data-list-lane="${column}"]`).first().waitFor({ state: "attached" });
  }
});

test("phone: switching layouts keeps the selected lane and leaves only the active board mounted", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone" });
  await lane(page, "Bonding").tap();
  await laneBecomes(page, "Bonding");
  await row("SNOW").waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("[data-phone-home]").waitFor({ state: "detached" });
  await page.locator("[data-desktop-home] [data-list-lane=graduating]").first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-desktop-home]").waitFor({ state: "detached" });
  await laneBecomes(page, "Bonding");
  await row("SNOW").waitFor();
  await lane(page, "New").tap();
  await laneBecomes(page, "New");
  await row("MOON").waitFor();
});

test("phone: swipe reaches an unprepared lane even when idle work cannot run", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
    window.cancelIdleCallback = () => {};
  });
  await home.page.reload();
  await home.row("MOON").waitFor();
  await home.live();
  assert.equal(await home.page.locator("[data-phone-home] [data-list-lane=graduating]").count(), 0);
  const pager = home.page.locator(".ln-pg");
  const box = (await pager.boundingBox())!;
  await swipe(home.page, box.x + box.width / 2, box.y + 100, -300, 0);
  await laneBecomes(home.page, "Bonding");
  await home.row("SNOW").waitFor({ timeout: 5_000 });
});

test("phone: a swipe changes the lane and the pill follows; a vertical scroll does not", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.row("MOON").waitFor();
  const pager = home.page.locator(".ln-pg");
  const box = (await pager.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + 100;

  await swipe(home.page, x, y + 200, 0, -300);
  await home.page.waitForTimeout(600);
  assert.equal(await checkedLane(home.page), "New", "scrolling down keeps the lane");

  await swipe(home.page, x, y, -300, 0);
  await laneBecomes(home.page, "Bonding");
  await home.row("SNOW").waitFor({ timeout: 5_000 });

  await lane(home.page, "Graduated").click();
  await laneBecomes(home.page, "Graduated");
  await home.row("AUG").waitFor({ timeout: 5_000 });
});

test("phone: the five navigation icons keep accessible names and Launch opens the launch page", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.page.setViewportSize({ width: 320, height: 844 });
  const nav = home.page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Profile menu", exact: true }).waitFor();
  assert.equal((await nav.innerText()).trim(), "", "the bar shows icons without text");
  const controls = nav.getByRole("link").or(nav.getByRole("button"));
  assert.deepEqual(await controls.evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label"))),
    ["Home", "Swap", "Launch a coin", "Search", "Profile menu"]);
  assert.ok(await controls.evaluateAll((elements) => elements.every((element) => {
    const { width, height } = element.getBoundingClientRect();
    return width >= 44 && height >= 44;
  })), "each icon has a 44px touch target");
  const launch = nav.getByRole("link", { name: "Launch a coin" });
  assert.equal(await launch.getAttribute("href"), "/launch");
  await Promise.all([home.page.waitForURL(/\/launch$/, { timeout: 60_000 }), launch.click()]);
});

test("phone: a tab picked from the keyboard keeps focus on the tabs row", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  const page = home.page;
  const list = page.getByRole("tablist", { name: "Home lists" });
  await list.getByRole("tab", { name: "Launches", selected: true }).focus();
  for (const [key, name] of [["ArrowRight", "Trending"], ["ArrowRight", "Theses"], ["Home", "Launches"], ["ArrowLeft", "Theses"]] as const) {
    await page.keyboard.press(key);
    const active = list.getByRole("tab", { name, selected: true });
    await active.and(page.locator('[tabindex="0"]:focus-visible')).waitFor();
  }
});

test("phone: returning from Trending keeps the last buy still and rolls only on a new buy", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  const { page } = home;
  await home.row("MOON").waitFor();
  await home.live({ scope: "home_lanes" });

  // A fresh socket can precede the board subscribing to trade events.
  await page.locator('[data-phone-home][data-feed-live="true"]').waitFor();
  const buy = page.getByRole("link", { name: /bought \$16 \(5 SUI\) of Paper Moon/ });
  const first = await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
  await buy.locator(".tk-a:not(.tk-out)").waitFor();
  await home.row("MOON").locator('[data-side="buy"][data-tier]').waitFor();

  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Timeframe" }).waitFor();
  await page.getByRole("tab", { name: "Launches", exact: true }).click();
  await home.row("MOON").waitFor();

  assert.equal(await buy.count(), 1, "the last buy is there immediately");
  assert.equal(await buy.locator(".tk-a, .tk-b").count(), 0, "the last buy does not roll again");
  assert.equal(await home.row("MOON").locator('[data-side="buy"][data-tier]').count(), 0, "its row does not pop again");

  await home.live();
  const next = page.getByRole("link", { name: /bought \$22\.40 \(7 SUI\) of Pico/ });
  await stub.emitTrade({ symbol: "PICO", side: "buy", sui: 7 });
  await next.locator(".tk-a, .tk-b").first().waitFor();
  await home.row("PICO").locator('[data-side="buy"][data-tier]').waitFor();

  // Replay the first buy and send a previously undelivered buy with an older chain position.
  await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5, activityId: first.activity_id });
  await stub.emitTrade({ symbol: "HALO", side: "buy", sui: 3, activityId: "1000:0:1:0" });
  await home.row("HALO").locator('[data-side="buy"][data-tier]').waitFor();
  assert.equal(await home.row("MOON").locator('[data-side="buy"][data-tier]').count(), 0, "redelivery does not pop again");
  assert.equal(await next.count(), 1, "older activity does not replace the most recent buy");
});

test("phone: Movers takes a new timeframe's whole read, with no coin behind the pill", async (t) => {
  const { page } = await openHome(t, { frame: "phone" });
  await page.getByRole("tab", { name: "Trending" }).click();
  await page.getByRole("radiogroup", { name: "List" }).getByRole("radio", { name: "Movers" }).click();
  const rows = page.getByRole("tabpanel", { name: "Movers", exact: true }).locator("[data-list-row]");
  // The first ten end near the bottom of the screen, so the list reads on by itself and sorts the longer read in.
  const whole = async () => (await rows.count()) > 10 && (await page.getByRole("button", { name: /^(?:\d+ new coins?|New order)$/ }).count()) === 0;
  await eventually(whole, "24 hours: the longer read is listed");
  await timeframeTo(page, "1 hour");
  await eventually(whole, "1 hour: the longer read is listed");
});

test("phone: Trending's timeframe asks the Home read for that window", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.row("MOON").waitFor();
  const asked = await answerTrending(home.page);
  await home.page.getByRole("tab", { name: /^Trending/ }).click();
  const timeframe = home.page.getByRole("radiogroup", { name: "Timeframe" });
  await timeframe.waitFor();
  await home.page.getByText("Kestrel").or(home.page.getByText("KSTL")).first().waitFor();
  assert.equal(windowOf(asked.at(-1)), "24h", "Trending opens on 24 hours");

  await timeframe.getByRole("radio", { name: "1 hour" }).click();
  await home.page.waitForFunction(() => document.querySelector('[aria-label="1 hour"]')?.getAttribute("aria-checked") === "true");
  await assertEventually(() => windowOf(asked.at(-1)) === "1h", "a 1 h read");
  await timeframe.getByRole("radio", { name: "1 minute" }).click();
  await assertEventually(() => windowOf(asked.at(-1)) === "1m", "a 1 m read");
  assert.ok(asked.every(query => query.get("community_only") === "1"));
  const list = home.page.getByRole("tabpanel", { name: "Trending", exact: true });
  await list.getByText(/Kestrel|KSTL/).first().waitFor();
  assert.equal(await list.getByText(/Brook/i).count(), 0);
});

test("phone: a coin that leaves Trending while its reader holds the list stands there without a place", async (t) => {
  const { page } = await openHome(t, { frame: "phone" });
  let gone = false;
  const coins = POPULATED.slice(0, 5);
  await page.route(/\/api\/social\/home(\?|$)/, (route) => route.fulfill({ json: {
    ...homePage(gone ? coins.slice(1) : coins), window: windowOf(new URL(route.request().url()).searchParams), total: gone ? 4 : 5, pages: 1,
  } }));
  await page.getByRole("tab", { name: /^Trending/ }).click();
  const rows = page.getByRole("tabpanel", { name: "Trending", exact: true }).locator("[data-list-row]");
  const places = () => rows.evaluateAll((all) => all.map((row) => [...row.querySelectorAll(".num")].map((one) => one.textContent!).find((text) => /^#\d+$/.test(text)) ?? null));
  await eventually(async () => (await places()).join() === "#1,#2,#3,#4,#5", "five coins, each with its place");
  // A finger on the list holds its rows where they are.
  await rows.nth(4).dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
  await rows.nth(4).dispatchEvent("pointerup", { pointerType: "touch", bubbles: true });
  gone = true;
  // The next read brings it.
  await rows.first().and(page.locator("[inert]")).waitFor({ state: "attached", timeout: 40_000 });
  assert.deepEqual(await places(), [null, "#1", "#2", "#3", "#4"], "one coin is first");
});

test("phone: Trending's list end reads ten more rows while the read holds more", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  const asked = await answerTrending(home.page, 25);
  await home.page.getByRole("tab", { name: /^Trending/ }).click();
  await home.page.getByRole("tabpanel", { name: "Trending", exact: true }).getByRole("link").first().waitFor();
  await home.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await assertEventually(() => asked.some((query) => query.get("limit") === "20"), "a 20-row read");
  await timeframeTo(home.page, "1 hour");
  await assertEventually(() => windowOf(asked.at(-1)) === "1h" && (asked.at(-1)?.get("limit") ?? "10") === "10", () => `a new window at ten rows; asked ${asked.map(String).join(" | ")}`);
});

test("phone: Quick Buy offers another coin when SUI is short, in list and grid views", async (t) => {
  const { page, row } = await openHome(t, {
    frame: "phone",
    signedIn: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ amount: "200", pay: "sui" })) },
  });
  const buy = row("MOON").getByRole("button", { name: "Quick buy 200 SUI of Paper Moon, paid with another coin. You have 140.10 SUI." });
  for (const view of ["list", "grid"]) {
    await page.getByRole("radio", { name: `Show as ${view}` }).tap();
    await buy.waitFor({ timeout: 30_000 });
    assert.equal(await buy.innerText(), "Buy 200", view);
    assert.equal(await buy.getAttribute("data-unavailable"), null, view);
  }
});

test("phone: the Quick Buy sheet applies its currency and amount to curve and graduated coins", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  const quotes: Request[] = [];
  await home.page.route(/\/api\/social\/trades\/quote$/, (route) => {
    quotes.push(route.request());
    return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "e2e: nothing is sent" } } });
  });
  await home.row("MOON").waitFor();

  await home.page.getByRole("button", { name: "Your profile" }).click();
  await home.page.getByRole("menuitem", { name: "Quick Buy Settings" }).click();
  const sheet = home.page.getByRole("dialog", { name: "Quick Buy Settings" });
  await sheet.waitFor();
  await sheet.getByRole("radio", { name: /^Pay with USDC/ }).tap();
  const field = sheet.getByRole("textbox", { name: "Amount" });
  await field.fill("");
  assert.match(await sheet.getByRole("status").innerText(), /Enter an amount/);
  await field.fill("7");
  await sheet.getByRole("button", { name: "Done" }).click();
  await sheet.waitFor({ state: "hidden" });

  await home.row("MOON").getByRole("button", { name: "Quick buy 7 USDC of Paper Moon" }).waitFor();
  await home.page.getByRole("radio", { name: "Show as grid" }).tap();
  await home.row("MOON").getByText("Buy 7", { exact: true }).waitFor();
  await home.page.getByRole("radio", { name: "Show as list" }).tap();
  await lane(home.page, "Graduated").click();
  const buy = home.buyButton("AUG");
  await buy.waitFor();
  assert.match((await buy.getAttribute("aria-label")) ?? "", /7 USDC/);
  await buy.click();
  await assertEventually(() => quotes.length > 0, "the buy's quote request");
  const body = quotes[0]!.postDataJSON() as { in_coin: string; amount_in: string; side: string };
  assert.equal(body.side, "buy");
  assert.equal(body.amount_in, "7000000", "7 USDC in atoms");
  assert.equal(body.in_coin, USDC_COIN_TYPE);
  assert.equal(await home.page.getByText(/No market|no_pool/).count(), 0);
});

// A bonding coin's one-tap buy: the curve runner builds the sponsored curve buy (the stub's curve-buy route), waits
// for the trade wallet, and asks it once. No swap quote is read for a coin on its curve.
for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: a bonding coin's one-tap buy takes its curve, never the swap route`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    const quotes: Request[] = [];
    await home.page.route(/\/api\/social\/trades\/quote$/, (route) => {
      quotes.push(route.request());
      return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "e2e: nothing is sent" } } });
    });
    await home.row("MOON").waitFor();
    await home.live({ scope: "home_lanes" });
    // MOON is held by the test wallet. Its Sell control arrives with the signed-in holdings.
    if (frame === "phone") await home.row("MOON").getByRole("button", { name: /sell/i }).waitFor();
    await home.quickBuy("MOON");
    const request = await home.wallet.next(15_000);
    assert.equal(request.kind, "signTransaction");
    await home.expectNoDialog();
    assert.equal(quotes.length, 0, "no swap quote for a coin on its curve");
    assert.deepEqual((await stub.trades()).map((each) => `${each.kind} ${each.symbol}`), ["sponsor MOON"], "one curve build for MOON");
    assert.equal(home.wallet.requests().length, 1, "one signing request");
    assert.equal(await home.page.getByText(/No market|no_pool|did not connect/).count(), 0);
    await home.wallet.reject();
  });

  test(`${frame}: a bonding coin's one-tap buy signs on its curve`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    await home.row("MOON").waitFor();
    await home.live({ scope: "home_lanes" });
    // MOON is held by the test wallet. Its Sell control arrives with the signed-in holdings.
    if (frame === "phone") await home.row("MOON").getByRole("button", { name: /sell/i }).waitFor();
    const pill = home.buyButton("MOON");
    const launchId = launchIdOf(COINS.MOON!.n);
    let reads = 0;
    home.page.on("request", (request) => {
      if (!request.url().endsWith(".LedgerService/BatchGetObjects")) return;
      if (Buffer.from(request.postData() ?? "", "base64").includes(launchId)) reads += 1;
    });
    await home.quickBuy("MOON");
    await home.wallet.next(15_000);
    assert.ok(reads <= 1, "at most the fresh preflight reads the launch before signing");
    await home.expectNoDialog();
    await home.wallet.approve();
    const until = Date.now() + 15_000;
    let kinds: string[] = [];
    while (Date.now() < until) {
      kinds = (await stub.trades()).map((each) => `${each.kind} ${each.symbol}`);
      if (kinds.includes("execute MOON") && (await pill.getAttribute("aria-busy")) !== "true") break;
      await home.page.waitForTimeout(200);
    }
    assert.deepEqual(kinds, ["sponsor MOON", "execute MOON"], "the signed curve buy executed on the stub node");
    assert.notEqual(await pill.getAttribute("aria-busy"), "true", "the pill is free again");
    assert.equal(home.wallet.requests().length, 1, "one signing request");
  });
}

test("phone: the bell shows the dot while notifications are unread", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  // The stub starts with three unread notifications.
  const bell = home.page.getByRole("menuitem", { name: /^Signals/ });
  await home.page.getByRole("button", { name: "Your profile, unread notifications" }).tap({ timeout: 30_000 });
  await home.page.getByRole("menuitem", { name: "Signals, unread" }).waitFor();
  await home.page.route("**/api/social/me/notifications/unread*", (route) =>
    route.fulfill({ json: { unread_count: 0, ...(route.request().url().includes("newest=1") && { newest_unread_id: null }) } }));
  await home.page.reload({ waitUntil: "domcontentloaded" });
  await home.page.getByRole("button", { name: "Your profile", exact: true }).tap({ timeout: 30_000 });
  await home.page.getByRole("menuitem", { name: "Signals", exact: true }).waitFor();
  assert.equal(await bell.getAttribute("href"), "/notifications");
});

test("phone: the wallet pill opens the wallet and reprices after holdings load", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  const profile = home.page.locator("button[data-header-profile]:visible");
  await profile.click();
  const pill = home.page.getByRole("menuitem", { name: /^Portfolio / });
  await pill.filter({ hasText: /\$\d/ }).waitFor();
  await pill.click();
  const wallet = home.page.locator("#wl-sheet");
  await wallet.locator(".wl-sym").filter({ hasText: /^MOON$/ }).waitFor();
  await pill.waitFor({ state: "hidden" });

  await home.live({ scope: "home_lanes" });
  await stub.tick({ symbol: "MOON", cap: 18_800 });
  // The turning digits are a picture in a shadow root; the total is the text a screen reader gets.
  await home.page.waitForFunction(() => document.querySelector("#wl-sheet .wl-v")?.textContent === "$581.37");
  await home.page.keyboard.press("Escape");
  await wallet.waitFor({ state: "hidden" });
  await profile.click();
  await pill.filter({ hasText: "$581" }).waitFor();
});

async function timeframeTo(page: Page, name: string) {
  await page.getByRole("radiogroup", { name: "Timeframe" }).getByRole("radio", { name }).click();
}

test("phone: New and Bonding lanes receive five-minute curve volume", async (t) => {
  const { live, page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await row("MOON").waitFor();
  await live({ scope: "home:new" });
  await stub.tick({ symbol: "MOON", recentVolume: { usd: "16", usd_complete: true } });
  await row("MOON").locator('a[aria-description*="$16 volume from the first full minute"]').waitFor();
  await lane(page, "Bonding").click();
  await row("STONE").waitFor();
  await live({ scope: "home:graduating" });
  await stub.tick({ symbol: "STONE", recentVolume: { usd: "34", usd_complete: true } });
  await row("STONE").locator('a[aria-description*="$34 volume from the first full minute"]').waitFor();
});

async function assertEventually(check: () => boolean, what: string | (() => string), timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${typeof what === "string" ? what : what()}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test("phone: the profile menu opens Sound above the coin trade dock", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`, reducedMotion: true });
  const dock = page.locator("[data-coin-trade-dock]");
  await dock.getByRole("button", { name: "Buy", exact: true }).waitFor({ timeout: 30_000 });
  await dock.getByRole("button", { name: "Sell", exact: true }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Profile menu", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Sound", exact: true }).tap();
  await page.getByRole("dialog", { name: "Sound", exact: true }).waitFor();
});

test("phone: the chart leaves a drag from the screen's left edge to the browser, for the swipe back", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`, reducedMotion: true });
  const plot = page.locator("[data-kline-plot]").first();
  await plot.locator("canvas").first().waitFor();
  await page.evaluate(() => {
    const root = document.documentElement;
    addEventListener("touchmove", (event) => { if (event.defaultPrevented) root.dataset.claimed = ""; });
  });
  const claims = async (x: number) => {
    await page.evaluate(() => { delete document.documentElement.dataset.claimed; });
    const box = (await plot.boundingBox())!;
    await swipe(page, x, box.y + box.height / 2, 90, 0);
    return page.evaluate(() => "claimed" in document.documentElement.dataset);
  };
  // The chart takes a while to listen after its first canvas; a drag further in says when it does.
  await eventually(() => claims(120), "a drag further in to move the chart");
  for (const x of [1, 12, 23]) assert.equal(await claims(x), false, `a drag from ${x} px is the browser's`);
});

test("phone: the shared header keeps Sound and notifications in the profile menu", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "/settings", signedIn: true, reducedMotion: true });
  const header = page.locator("[data-shell-topbar]");
  const profile = page.locator("[data-shell-tabbar]").getByRole("button", { name: /^Your profile/ });
  await profile.waitFor();
  assert.equal(await header.getByRole("button", { name: "Sound", exact: true }).count(), 0);
  assert.equal(await header.getByLabel(/^Signals/).count(), 0);
  const target = await profile.boundingBox();
  assert.ok(target && target.width >= 44 && target.height >= 44);
  await profile.tap();
  assert.equal(await page.getByRole("menuitem", { name: "Leaderboard" }).getAttribute("href"), "/leaderboard");
  await page.getByRole("menuitem", { name: /^Signals/ }).waitFor();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).waitFor();
  await page.getByRole("menuitem", { name: "Sound", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Sound", exact: true });
  await sheet.getByRole("switch", { name: "Background music" }).waitFor();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await profile.and(page.locator(":focus")).waitFor();
});

test("phone: the shared header offers guest Sound on narrow screens with a mouse", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "/settings", reducedMotion: true });
  const speaker = page.getByRole("button", { name: "Sound", exact: true });
  const profile = page.locator("[data-shell-tabbar]").getByRole("button", { name: "Profile menu" });
  await speaker.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await profile.waitFor();
  assert.equal(await speaker.count(), 0);
  await profile.click();
  assert.equal(await page.getByRole("menuitem", { name: "Log out" }).count(), 0);
  await page.getByRole("menuitem", { name: "Sound", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Sound", exact: true });
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await profile.and(page.locator(":focus")).waitFor();
  await page.setViewportSize({ width: 1440, height: 844 });
  await speaker.waitFor();
});

test("phone: the live line and the Top 10 stand between the wallet and the tabs, whole on every width", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", signedIn: true, autoTicker: false, reducedMotion: true });
  const home = page.locator("[data-phone-home]");
  const topTen = home.getByRole("list", { name: "Top 10 trending coins" });
  const line = home.locator("[data-home-live-trade]");
  await row("MOON").first().waitFor();
  await topTen.waitFor();
  await line.getByRole("link", { name: /ago\. Open / }).waitFor();
  for (const width of [320, 393, 430]) {
    await page.setViewportSize({ width, height: 852 });
    const [header, wallet, live, ranks, lists] = await Promise.all([
      home.locator("header.bar"), home.locator("header.bar").getByRole("button", { name: /^Portfolio/ }), line,
      home.locator("[data-home-top-ten]"), home.getByRole("tablist", { name: "Home lists" }),
    ].map((part) => part.boundingBox()));
    assert.ok(header && wallet && live && ranks && lists && wallet.height >= 44 && live.height >= 44 && ranks.height >= 44);
    assert.ok(live.y >= header.y + header.height + 3 && live.width > width * 0.9);
    assert.ok(ranks.y >= live.y + live.height && lists.y >= ranks.y + ranks.height + 3);
    assert.ok(await line.locator(".tk-in").evaluate((text) => text.scrollWidth <= text.clientWidth + 1), `the trade is whole at ${width}px`);
    const first = topTen.getByRole("link").first();
    assert.ok(await first.locator(".ticker").evaluate(symbol => symbol.scrollWidth <= symbol.clientWidth + 1));
  }
  await home.getByRole("button", { name: "Open the Top 10 in Trending" }).tap();
  await home.getByRole("tab", { name: "Trending", selected: true }).waitFor();
  await home.getByRole("radio", { name: "24 hours", checked: true }).waitFor();
});

test("phone: scrolling down leaves the tabs and a small scroll up brings the rest back; the page moving by itself does neither", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", signedIn: true, autoTicker: false });
  await row("MOON").first().waitFor();
  await page.locator("[data-home-top-ten] li").first().waitFor();
  const parts = () => page.evaluate(() => ["[data-shell-topbar]", "[data-home-live-trade]", "[data-home-top-ten]", '[aria-label="Home lists"]', "[data-home-filters]"]
    .map((part) => Math.round(document.querySelector(`[data-phone-home] ${part}`)!.getBoundingClientRect().bottom)));
  /** Waits for the parts to stop where they are going. */
  const settled = async (at: (bottoms: number[]) => boolean, what: string) => {
    for (let tries = 0; tries < 40; tries++) {
      if (at(await parts())) return;
      await page.waitForTimeout(50);
    }
    assert.fail(`${what}: ${await parts()}`);
  };
  const rest = await parts();
  const whole = (now: number[]) => now.every((bottom, at) => Math.abs(bottom - rest[at]!) <= 1);
  // The filters may still lie behind the tabs, near the head of the page.
  const tabsOnly = (now: number[]) => now[3]! > 40 && now[3]! < 60 && now.every((bottom, at) => at === 3 || bottom <= (at === 4 ? now[3]! : 0));
  /** Under a hand: in steps, as a finger or a wheel gives them. */
  const scroll = async (by: number) => {
    for (let step = 0; step < 10; step++) {
      await page.mouse.wheel(0, by / 10);
      await page.waitForTimeout(16);
    }
  };
  await page.mouse.move(195, 500);
  await scroll(300);
  await settled(tabsOnly, "only the tabs stay");
  // Two rows of the list more than at rest.
  assert.ok(rest[4]! - (await parts())[3]! > 128);
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollBy(0, -80));
  await page.waitForTimeout(400);
  assert.ok(tabsOnly(await parts()), "rows that move the page bring nothing back");
  await scroll(-40);
  await settled(whole, "everything is back");
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollBy(0, 160));
  await page.waitForTimeout(400);
  assert.ok(whole(await parts()), "rows that move the page put nothing away");
  await scroll(200);
  await settled(tabsOnly, "only the tabs stay");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await settled(whole, "the top of the page has it all");
});

test("phone: Profile opens live service details, refreshes and restores focus without a dock slot", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 568 });
  // What the live connection and the health read did, for the message of a failure.
  const heard: string[] = [];
  const hear = (what: string) => heard.push(`${new Date().toISOString().slice(14, 23)} ${what}`);
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (pathname === "/api/social/health" || pathname === "/api/launchpad/market/ticket") hear(`${response.status()} ${pathname}`);
  });
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/v1/socket")) return;
    hear("socket opens");
    socket.on("framereceived", ({ payload }) => { if (/^event: (status|close|set)\n/.test(String(payload))) hear(String(payload).replace(/\s+/g, " ").slice(0, 160)); });
    socket.on("close", () => hear("socket closes"));
  });
  await row("MOON").first().waitFor();
  await live({ scope: "home_lanes" });
  const nav = page.getByRole("navigation", { name: "Main" });
  const profile = nav.getByRole("button", { name: /^Your profile/ });
  await profile.tap();
  const item = page.getByRole("menuitem", { name: /^Service status:/ });
  await item.locator('[data-tone="healthy"]').waitFor();
  // Status opens under the finger that tapped Profile.
  await passDoubleTap(page);
  await item.tap();
  const sheet = page.getByRole("dialog", { name: "Service status" });
  // Signing in opens a second socket, and the prices read "Reconnecting" until it answers.
  await sheet.getByText("Services online", { exact: true }).waitFor({ timeout: 30_000 }).catch(async (cause: unknown) => {
    throw new Error(`The sheet reads "${(await sheet.innerText()).replace(/\s+/g, " ")}" after:\n${heard.join("\n")}`, { cause });
  });
  await sheet.getByText("Live", { exact: true }).waitFor();
  await sheet.getByText("Sui connection", { exact: true }).waitFor();
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/social/health");
  await sheet.getByRole("button", { name: "Refresh", exact: true }).tap();
  assert.ok((await refreshed).ok());
  await sheet.getByRole("button", { name: "Close", exact: true }).tap();
  await profile.and(page.locator(":focus")).waitFor();
  assert.equal(await nav.getByRole("link").or(nav.getByRole("button")).count(), 5);
  assert.equal(await page.getByRole("button", { name: /^Service status:/ }).count(), 0);
});

// Fails if a message that comes by itself takes the tap meant for a place in the menu.
test("phone: a message stands over the open profile menu, on the smallest screen too", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", signedIn: true });
  await page.setViewportSize({ width: 320, height: 568 });
  await row("MOON").first().waitFor();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Your profile/ }).tap();
  const menu = page.getByRole("menu", { name: "Profile menu" });
  await menu.waitFor();
  const message = page.locator("[data-sonner-toast]", { hasText: "Vesting ready to claim" });
  await message.waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => {
    const [toast, sheet] = ["[data-sonner-toast]", "[role=menu]"].map((what) => document.querySelector(what)!.getBoundingClientRect());
    return toast!.top >= 0 && toast!.bottom <= sheet!.top;
  });
  await message.getByRole("button", { name: "Dismiss" }).tap();
  await message.waitFor({ state: "detached" });
});

test("phone: Back in every sheet the profile menu opens returns to it, and Close leaves it shut", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", signedIn: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await row("MOON").first().waitFor();
  const profile = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Your profile/ });
  const menu = page.getByRole("menu", { name: "Profile menu", exact: true });
  // The menu ignores the second tap of a double tap, so each choice comes after one could.
  const open = async () => { await profile.tap(); await passDoubleTap(page); };
  await open();
  for (const [item, title] of [
    ["Quick buy settings", "Quick Buy Settings"], ["Display", "Display"], ["Theme", "Theme"], ["Sound", "Sound"], [/^Service status/, "Service status"],
  ] as const) {
    const sheet = page.getByRole("dialog", { name: title, exact: true });
    await menu.getByRole("menuitem", { name: item, exact: true }).tap();
    await sheet.getByRole("button", { name: "Back", exact: true }).tap();
    await sheet.waitFor({ state: "detached" });
    // The leaving sheet hands focus back; the menu it opened keeps it and stays.
    await menu.and(page.locator(":focus-within")).waitFor();
    await menu.getByRole("menuitem", { name: item, exact: true }).tap();
    await sheet.getByRole("button", { name: "Close", exact: true }).tap();
    await sheet.waitFor({ state: "detached" });
    assert.equal(await menu.count(), 0);
    await open();
  }
});

test("phone: guests can check a price delay in Profile and see it recover in the same sheet", async (t) => {
  const { page } = await openHome(t, { frame: "phone", laneMode: "stale", reducedMotion: true });
  await page.getByRole("button", { name: /Service status: .*Prices may be delayed/ }).waitFor();
  const profile = page.getByRole("button", { name: "Profile menu" });
  await profile.click();
  const item = page.getByRole("menuitem", { name: /^Service status:/ });
  await item.locator('[data-tone="degraded"]').waitFor();
  await passDoubleTap(page);
  await item.click();
  const sheet = page.getByRole("dialog", { name: "Service status" });
  await sheet.getByText(/Prices may be delayed/).waitFor().catch(async (error: Error) => { throw new Error(`${error.message}\nThe window says: ${await sheet.innerText()}`); });
  await stub.laneMode("full");
  await sheet.getByText("Live", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await profile.and(page.locator(":focus")).waitFor();
});

test("phone: Sound fits a small screen and restores focus", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await row("MOON").first().waitFor();
  await page.setViewportSize({ width: 320, height: 568 });
  const profile = page.getByRole("button", { name: "Profile menu" });
  assert.equal(await page.getByRole("button", { name: "Sound", exact: true }).count(), 0);
  await profile.click();
  const sound = page.getByRole("menuitem", { name: "Sound", exact: true });
  await sound.click();
  const sheet = page.getByRole("dialog", { name: "Sound", exact: true });
  const close = sheet.getByRole("button", { name: "Close", exact: true });
  const music = sheet.getByRole("switch", { name: "Background music" });
  await music.waitFor();
  for (const checked of ["true", "false"]) {
    await music.tap();
    await music.and(page.locator(`[aria-checked="${checked}"]`)).waitFor();
  }
  assert.equal(await sheet.getByRole("switch").count(), 3);
  await sheet.getByRole("slider", { name: "Volume" }).waitFor();
  assert.equal(await sheet.evaluate(node => node.scrollWidth), await sheet.evaluate(node => node.clientWidth));
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  // The dialog returns focus after its exit transition, once the profile button is interactive again.
  await profile.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await sound.click();
  await music.waitFor();
  await close.click();
});

test("phone: Profile opens the public leaderboard and columns stay aligned as the screen widens", async (t) => {
  const { page } = await openHome(t, { frame: "phone", reducedMotion: true });
  const { board } = await import("../../src/components/blast-ui/blocks/leaderboard/example-board.ts");
  const { assertLeaderboardLayout } = await import("../lib/leaderboard-layout.ts");
  await page.route("**/api/social/home/traders**", route => route.fulfill({ json: board }));
  await page.getByRole("button", { name: "Profile menu", exact: true }).tap();
  const leaderboard = page.getByRole("menuitem", { name: "Leaderboard" });
  // As with Launch, next dev compiles the route on the first visit.
  await Promise.all([page.waitForURL("**/leaderboard", { timeout: 60_000 }), leaderboard.tap()]);
  for (const width of [390, 320, 360, 420, 480, 760, 768, 1360, 1920, 2560, 3440]) {
    await page.setViewportSize({ width, height: 844 });
    await assertLeaderboardLayout(page);
  }
});

test("phone: every button of the tab bar stands in the middle of it", async (t) => {
  const { page } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  const bar = page.locator("[data-shell-tabbar]").filter({ visible: true });
  await bar.waitFor();
  const off = await bar.evaluate(node => {
    const box = node.getBoundingClientRect();
    return [...node.querySelectorAll<HTMLElement>(":scope > a, :scope > button, [aria-label='Profile menu']")].map(one => {
      const { top, height } = one.getBoundingClientRect();
      return [Math.round(height), Math.round(top + height / 2 - box.top - box.height / 2)];
    });
  });
  assert.deepEqual(off, Array.from({ length: 5 }, () => [44, 0]));
});

test("phone: the leaderboard's leader stands on the podium, then in the bar once it scrolls away", async (t) => {
  const { page } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  const { account, board } = await import("../../src/components/blast-ui/blocks/leaderboard/example-board.ts");
  const traders = Array.from({ length: 30 }, (_, i) => account(i + 1, i ? `trader_${i}` : VIEWER.callsign, `${900 - i * 20}.00`, { holdings_total: 1 }));
  await page.route("**/api/social/home/traders**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const [page_, limit] = [Number(query.get("page")), Number(query.get("limit"))];
    return route.fulfill({ json: { ...board, page: page_, limit, total: 30, global_total: 30, traders: traders.slice((page_ - 1) * limit, page_ * limit) } });
  });
  await page.goto("/leaderboard");
  await page.getByText("#1 You").waitFor({ timeout: 60_000 });
  const bar = page.locator('section[aria-label="Your place"]');
  await bar.waitFor({ state: "hidden" });
  await page.evaluate(() => scrollBy(0, 900));
  await bar.getByText("$20 ahead of #2").waitFor();
  const [box, tabs] = [await bar.boundingBox(), await page.locator("[data-shell-tabbar]").boundingBox()];
  assert.ok(box && tabs && box.y + box.height <= tabs.y, "the bar stands clear of the tab bar");
  await bar.getByRole("button").tap();
  await bar.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => scrollY < 200), true, "a tap goes back to the podium");
});

test("coin trading stays reachable as the tablet rail stacks", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`, reducedMotion: true });
  const dock = page.locator("[data-coin-trade-dock]");
  const ticket = page.locator('section[aria-label="Trade"]');
  for (const width of [3440, 1512, 1280, 1279, 980, 820, 761, 760, 390, 320, 768, 1024]) {
    const height = width === 320 ? 568 : 844;
    await page.setViewportSize({ width, height });
    const target = width < 1280 ? dock : ticket;
    await target.waitFor({ state: "visible" });
    assert.equal(await (width < 1280 ? ticket : dock).isVisible(), false);
    const box = await target.boundingBox();
    assert.ok(box && box.y >= 0 && box.y < height - 44 && box.x >= 0 && box.x + box.width <= width, `trade at ${width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `overflow at ${width}`);
    if (width < 1280) assert.deepEqual((await dock.locator("button").allTextContents()).slice(-2), ["Buy", "Sell"]);
  }
});
