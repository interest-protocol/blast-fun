/**
 * The desktop Home (1440 px): one test per control the desktop owner wires. The quote route is answered
 * in the page, so a buy stops at its first request; everything else is the stub's.
 */
import { openQuickBuySettings } from "../lib/quick-buy-settings.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { APP_HOME_PATH } from "@blast/core/modules/social/contracts/app-home.ts";

import type { Locator, Page, Request } from "playwright-core";

import { FEEL_SOUND_KEY } from "../../src/components/blast-feel/feel-sound-pref.ts";
import { APP_HOME_PREFS_COOKIE } from "../../src/components/social/app-home/app-home-model.ts";
import { COINS, openSwap, openHome, waitForDesktopToolbar, waitForPress } from "../lib/home.ts";
import { stub } from "../lib/stub.ts";
import { poolOf } from "../stub/board.ts";

const SUI_TYPE = "0x2::sui::SUI";
const short = (type: string) => type.replace(/^0x0+/, "0x");

const laneRows = (page: Page, lane: string) => page.locator(".lane-hd", { has: page.getByRole("heading", { name: lane, exact: true }) }).locator("xpath=..").locator(".lr2");
const moreButton = (page: Page) => page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "More" });

/** Opens a header or toolbar popover; its controls are then found on the page (one popover is open at a time). */
async function openPopover(page: Page, trigger: Locator, title: string): Promise<Page> {
  // A click that lands before the header hydrates is lost (the server's button has no handler yet): press again.
  const heading = page.getByRole("heading", { name: title, exact: true });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // A window whose code is still loading can open during this wait and cover the trigger: the heading decides then.
    if (attempt === 0) await trigger.click();
    else await trigger.click({ timeout: 2_000 }).catch(() => undefined);
    if (await heading.waitFor({ timeout: 2_000 }).then(() => true, () => false)) return page;
  }
  await heading.waitFor();
  return page;
}

/** The Home read's window: the read leaves out its default, 24 hours. */
const windowOf = (query: URLSearchParams | undefined) => query && (query.get("window") ?? "24h");

async function assertEventually(check: () => boolean | Promise<boolean>, what: string | (() => string), timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${typeof what === "string" ? what : what()}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Every Home read the page makes: the query of each `/api/social/home` call. */
function homeReads(page: Page): URLSearchParams[] {
  const asked: URLSearchParams[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/social/home") asked.push(url.searchParams);
  });
  return asked;
}

test("desktop: reaching the end of Launches loads more coins", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  await home.live({ scope: "home_lanes" });
  const rows = laneRows(home.page, "New");
  const before = await rows.count();
  assert.equal(await home.page.getByText("Loading more coins", { exact: true }).count(), 0, "local rows need no loading ring");
  await home.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await assertEventually(async () => (await rows.count()) >= before + 4, "four more coins in New");
});

test("desktop: a missing daily change leaves the market cap on its baseline", async t => {
  const { page } = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
  const quote = page.locator('.lr2 [data-cap][data-change="true"]').first();
  await quote.waitFor();
  // Compare identical figures in the same lane without waiting for a particular live tick.
  const shifts = await quote.evaluate(node => {
    const cap = node.querySelector(".lr-mc")!;
    const change = node.querySelector(".k-delta")!;
    const wrapper = node.closest(".k-qb")!;
    const classes = wrapper.className;
    function measure() {
      const top = cap.getBoundingClientRect().top;
      change.remove();
      node.setAttribute("data-change", "false");
      const shift = cap.getBoundingClientRect().top - top;
      node.setAttribute("data-change", "true");
      node.append(change);
      return shift;
    }
    const root = document.documentElement.style;
    const fontSize = root.fontSize;
    try {
      const withBuy = measure();
      root.fontSize = "20px";
      const enlargedWithBuy = measure();
      // Rows without a buy route have only the base wrapper, with no QuickTrade grid.
      wrapper.className = "k-qb";
      const enlargedWithoutBuy = measure();
      root.fontSize = fontSize;
      return { withBuy, withoutBuy: measure(), enlargedWithBuy, enlargedWithoutBuy };
    } finally {
      root.fontSize = fontSize;
      wrapper.className = classes;
    }
  });
  for (const [mode, shift] of Object.entries(shifts)) {
    assert.ok(Math.abs(shift) <= 1, `market cap moved by ${shift}px (${mode})`);
  }
});

test("desktop: Launches reserves three columns from the first visible frame on reload", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop" });
  await row("MOON").waitFor();
  await page.addInitScript(() => {
    const widths: number[] = [];
    Reflect.set(window, "__laneWidths", widths);
    function sample() {
      const first = document.querySelector(".lane-col")?.getBoundingClientRect();
      if (first?.width) widths.push(first.width);
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await row("MOON").waitFor();
  // Stacked lanes are visible too. Wait for the actual desktop grid before
  // comparing every frame, including any painted before the CSS arrived.
  await page.waitForFunction(() => {
    const boxes = Array.from(document.querySelectorAll(".lane-col"), lane => lane.getBoundingClientRect());
    return boxes.length === 3 && boxes.every((box, i) => box.width > 0 && box.top === boxes[0]!.top
      && (i === 0 || box.left >= boxes[i - 1]!.right)) && Reflect.get(window, "__laneWidths").length > 0;
  });
  const widths: number[] = await page.evaluate(() => Reflect.get(window, "__laneWidths"));
  const settled = await page.locator(".lane-col").first().evaluate((element) => element.getBoundingClientRect().width);
  // A classic scrollbar can take a few pixels from each third.
  assert.ok(widths.every(width => Math.abs(width - settled) <= 8), `New changed width on reload: ${widths} → ${settled}`);
});

test("desktop: Launches keeps readable lanes from compact windows to ultrawide", async (t) => {
  // Signed in, because a guest has no dock to measure.
  const { page, row } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true, theme: "light" });
  await row("MOON").waitFor();
  await page.locator("[data-shell-dock]").waitFor();
  const panel = page.getByRole("tabpanel", { name: "Launches" });
  const switcher = panel.getByRole("radiogroup", { name: "Lane" });
  const headings = panel.getByRole("heading", { name: /^(New|Bonding|Graduated)$/ });

  // The 64px rail sits 12px inside the viewport. The header and board share
  // a centered 160rem column and matching gutters clamped to 20–48px.
  const RAIL = 76, MEASURE = 2560;
  const expected = (layoutWidth: number, viewport: number) => {
    const column = layoutWidth - RAIL;
    const measure = Math.min(column, MEASURE);
    const gutter = Math.min(48, Math.max(20, viewport / 48));
    return { width: Math.round(measure - gutter * 2), x: RAIL + (column - measure) / 2 + gutter, gutter };
  };
  const measure = () => panel.evaluate((element) => {
    const rail = document.querySelector("[data-shell-rail]")!.getBoundingClientRect();
    const toolbar = document.querySelector(".hm-lhd")!.getBoundingClientRect();
    const board = element.closest(".k-card.list")!.getBoundingClientRect();
    const dock = document.querySelector("[data-shell-dock]")!.getBoundingClientRect();
    const columns = [...element.querySelectorAll(".lane-col")].map((column) => Math.round(column.getBoundingClientRect().width));
    // The tabs, not the toolbar box: the box spans the board whatever happens inside it, so it
    // stayed at the board's edge while the tabs themselves sat 46px in.
    const tabs = document.querySelector(".hm-tabs")!.getBoundingClientRect();
    return {
      x: Math.round(board.x),
      tabsX: Math.round(tabs.x),
      toolbarX: Math.round(toolbar.x),
      toolbarWidth: Math.round(toolbar.width),
      gap: Math.round(board.y - toolbar.bottom),
      width: Math.round(board.width),
      // This page scrolls on `body`, so the classic scrollbar comes out of BODY's width, not the
      // document element's: at a 1280 window body is 1270 while documentElement stays 1280.
      layoutWidth: document.body.clientWidth,
      // The header's padded box and the body's: one measure, so the same edges.
      headerEdges: (() => { const r = document.querySelector("header.bar > .gut")!.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })(),
      bodyEdges: (() => { const r = element.closest(".gut")!.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })(),
      leftOfBoard: Math.round(board.x - rail.right),
      dockClear: dock.left >= rail.right && dock.right <= document.documentElement.clientWidth,
      columns,
    };
  });

  for (const width of [1024, 1172, 1280, 1600, 1920, 2560, 3440]) {
    await page.setViewportSize({ width, height: 768 });
    assert.equal(await headings.count(), 3);
    await switcher.waitFor({ state: "hidden" });
    const geometry = await measure();
    const want = expected(geometry.layoutWidth, width);
    assert.equal(geometry.width, want.width, `board fills its measure at ${width}`);
    assert.ok(Math.abs(geometry.x - want.x) <= 1, `board keeps its left edge at ${width}`);
    assert.deepEqual(geometry.headerEdges, geometry.bodyEdges, `header and body share their edges at ${width}`);
    assert.equal(geometry.toolbarX, geometry.x, `toolbar starts with the board at ${width}`);
    assert.equal(geometry.tabsX, geometry.x, `tabs start with the board at ${width}`);
    assert.equal(geometry.toolbarWidth, geometry.width, `toolbar spans the board at ${width}`);
    assert.equal(geometry.gap, 16, `toolbar keeps its gap at ${width}`);
    assert.equal(geometry.dockClear, true, `dock fits beside the rail at ${width}`);
    assert.equal(geometry.columns.length, 3, `three lanes at ${width}`);
    const [first, ...rest] = geometry.columns;
    assert.ok(rest.every((column) => Math.abs(column - first) <= 1), `lanes stay equal at ${width}`);
    // Two .5rem gaps and nothing at the sides: the outer lanes stand on the line of the tabs and the dock.
    assert.ok(Math.abs(geometry.columns.reduce((a, b) => a + b, 0) + 16 - geometry.width) <= 2,
      `lanes fill the board at ${width}`);
    if (geometry.layoutWidth - RAIL <= MEASURE) assert.equal(geometry.leftOfBoard, Math.round(want.gutter), `board keeps its gutter past the rail at ${width}`);
  }

  // One lane and the switcher, with the board still growing with the window.
  for (const width of [820, 970]) {
    await page.setViewportSize({ width, height: 768 });
    await switcher.waitFor();
    const geometry = await measure();
    const want = expected(geometry.layoutWidth, width);
    assert.equal(geometry.width, want.width, `board fills its measure at ${width}`);
    assert.ok(Math.abs(geometry.x - want.x) <= 1, `board keeps its left edge at ${width}`);
    assert.deepEqual(geometry.headerEdges, geometry.bodyEdges, `header and body share their edges at ${width}`);
    assert.equal(geometry.toolbarX, geometry.x, `toolbar starts with the board at ${width}`);
    assert.equal(geometry.tabsX, geometry.x, `tabs start with the board at ${width}`);
    assert.equal(geometry.gap, 16, `toolbar keeps its gap at ${width}`);
    assert.equal(geometry.dockClear, true, `dock fits beside the rail at ${width}`);
  }

  await page.setViewportSize({ width: 970, height: 560 });
  await switcher.waitFor();
  assert.deepEqual(await headings.allTextContents(), ["New"]);
  await switcher.getByRole("radio", { name: "New" }).focus();
  await page.keyboard.press("ArrowRight");
  await panel.getByRole("heading", { name: "Bonding", exact: true }).waitFor();
  assert.equal(await headings.count(), 1);
  await row("SNOW").waitFor();
  await row("MOON").waitFor({ state: "hidden" });
  await openPopover(page, panel.getByRole("button", { name: "Filters for Bonding" }), "Filters");
  await page.keyboard.press("Escape");

  await page.evaluate(() => window.scrollTo(0, 320));
  await assertEventually(async () => await panel.evaluate((element) => {
    const toolbar = document.querySelector(".hm-lhd")!.getBoundingClientRect();
    const stage = element.querySelector<HTMLElement>(".lane-hd[data-stage='graduating']")!.getBoundingClientRect();
    const selector = element.firstElementChild!.getBoundingClientRect();
    return window.scrollY > 100 && Math.abs(selector.top - toolbar.bottom) <= 1
      && Math.abs(stage.top - selector.bottom) <= 1 && stage.height === 44;
  }), "the compact switch and stage heading pin beneath the toolbar");

  await switcher.getByRole("radio", { name: "Graduated" }).click();
  await panel.getByRole("heading", { name: "Graduated" }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await headings.count(), 3);
  await page.setViewportSize({ width: 970, height: 560 });
  assert.deepEqual(await headings.allTextContents(), ["Graduated"]);

  await page.setViewportSize({ width: 1440, height: 900 });
  const filters = await openPopover(page, panel.getByRole("button", { name: "Filters for Bonding" }), "Filters");
  await page.setViewportSize({ width: 970, height: 560 });
  assert.deepEqual(await headings.allTextContents(), ["Bonding"]);
  await filters.getByRole("heading", { name: "Filters", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await assertEventually(async () => await panel.getByRole("button", { name: "Filters for Bonding" })
    .evaluate((button) => document.activeElement === button), "Escape returns focus to the visible Bonding filter");
});

test("desktop: a lane's own filter narrows only that lane, and Reset brings it back", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("SNOW").waitFor();
  await home.row("DRIFT").waitFor();
  const appHomeRequests: string[] = [];
  home.page.on("request", (request) => {
    if (new URL(request.url()).pathname === APP_HOME_PATH) appHomeRequests.push(request.url());
  });
  const laneFilters = home.page.getByRole("button", { name: /^Filters for Bonding/ });
  let pop = await openPopover(home.page, laneFilters, "Filters");
  await pop.getByRole("textbox", { name: "Market cap at least, dollars" }).fill("45000");
  await home.page.keyboard.press("Escape");
  await home.row("DRIFT").waitFor({ state: "detached" });
  await home.row("SNOW").waitFor();
  await home.row("MOON").waitFor();
  assert.match((await laneFilters.getAttribute("aria-label")) ?? "", /Bonding/);

  // The Bonding cap is a field the read backs, so it goes to the server as the lane's own bound.
  assert.ok(appHomeRequests.some((url) => new URL(url).searchParams.get("graduating_min_cap") === "45000"),
    `the Bonding floor reaches the Home read (asked ${JSON.stringify(appHomeRequests)})`);

  pop = await openPopover(home.page, laneFilters, "Filters");
  await pop.getByRole("button", { name: "Reset", exact: true }).click();
  await home.page.keyboard.press("Escape");
  await home.row("DRIFT").waitFor();
});

test("desktop: hotkeys remap, refuse a clash, swap with a holder, fire, persist and reset", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.row("MOON").waitFor();
  const page = home.page;
  await page.locator('[data-header-balance="ready"]').waitFor({ timeout: 30_000 });
  const pop = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  await page.locator("body").press("?");
  await pop.waitFor();

  // A symbol on a tab is refused: Search's "/" cannot go to Launches.
  await pop.getByRole("button", { name: "Search hotkey, /. Change" }).click();
  await page.keyboard.press("q");
  assert.match(await pop.getByRole("status").innerText(), /Q is Launches\. Pick another key/);
  await page.keyboard.press("Escape");

  // Remap Sound to K.
  await pop.getByRole("button", { name: "Sound hotkey, M. Change" }).click();
  await page.keyboard.press("k");
  await pop.getByRole("button", { name: "Sound hotkey, K. Change" }).waitFor();

  // A letter held by another action swaps: List / Grid takes U, SUI / USDC gets G.
  await pop.getByRole("button", { name: "List / Grid hotkey, G. Change" }).click();
  await page.keyboard.press("u");
  await pop.getByRole("button", { name: "SUI / USDC hotkey, G. Change" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Hotkeys", exact: true }).waitFor({ state: "hidden" });

  const sound = page.getByRole("button", { name: "Sound", exact: true });
  assert.equal(await sound.getAttribute("aria-keyshortcuts"), "K");
  await page.locator("body").press("k");
  const soundMenu = page.getByRole("dialog", { name: "Sound", exact: true });
  await soundMenu.waitFor();
  await page.keyboard.press("Escape");
  await soundMenu.waitFor({ state: "detached" });
  await page.locator("body").press("u");
  await page.getByRole("radio", { name: "Grid" }).and(page.locator('[aria-checked="true"]')).waitFor();
  await page.locator("body").press("g");
  // The pay coin lives in the ⚡ Preset now: the key flips it without opening it.
  const preset = await openQuickBuySettings(page);
  await preset.getByRole("radio", { name: /^USDC/ }).and(page.locator('[aria-checked="true"]')).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Buy preset", exact: true }).waitFor({ state: "hidden" });
  await page.locator("body").press("w");
  await page.getByRole("tab", { name: "Trending" }).and(page.locator('[aria-selected="true"]')).waitFor();
  await page.locator("body").press("?");
  await page.getByRole("heading", { name: "Hotkeys", exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // Saved: a reload keeps them.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("[data-shell-dock]").waitFor();
  await openPopover(page, page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Search", exact: true }), "Search");
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  await search.getByRole("button", { name: /Hotkeys/ }).click();
  await search.waitFor({ state: "hidden" });
  await pop.waitFor();
  await pop.getByRole("button", { name: "Sound hotkey, K. Change" }).waitFor();
  // One Blast mode, on its own key: B since 2026-12-25.
  await pop.getByRole("button", { name: "Blast mode hotkey, B. Change" }).waitFor();
  assert.equal(await pop.getByRole("button", { name: /^Blast mode hotkey/ }).count(), 1);

  await pop.getByRole("button", { name: "Reset", exact: true }).click();
  await pop.getByRole("button", { name: "Sound hotkey, M. Change" }).waitFor();
  await pop.getByRole("button", { name: "List / Grid hotkey, G. Change" }).waitFor();
});

test("desktop: a rebound Search shortcut opens the modal and Escape restores the Home shortcuts", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await home.page.locator('[data-header-balance="ready"]').waitFor();
  await waitForDesktopToolbar(home.page);
  await home.row("MOON").waitFor();
  const page = home.page;
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const field = search.getByRole("combobox", { name: "Search coins, people and theses" });
  const pop = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  await page.locator("body").press("?");
  await pop.waitFor();

  // Swap takes "/"; Search gets Swap's S without opening during the rebind.
  await pop.getByRole("button", { name: "Swap hotkey, S. Change" }).click();
  await page.keyboard.press("/");
  await pop.getByRole("button", { name: "Search hotkey, S. Change" }).waitFor();
  assert.equal(await search.count(), 0);
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Hotkeys", exact: true }).waitFor({ state: "hidden" });

  await page.locator("body").press("s");
  await page.keyboard.type("moon");
  assert.equal(await field.inputValue(), "moon", "the first character goes to Search without a click");
  assert.equal(await field.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");

  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });
  await page.keyboard.press("/");
  const swap = page.getByRole("dialog", { name: "Swap", exact: true });
  // Search is still closing. Its return of the focus must not take it from Swap's amount.
  await swap.waitFor();
  await page.waitForTimeout(300);
  await page.keyboard.type("5");
  await assertEventually(async () => await swap.getByRole("textbox", { name: "You pay", exact: true }).inputValue() === "5", "typing replaces the preset");
  assert.equal(await search.count(), 0);
  await page.keyboard.press("Escape");
  await swap.waitFor({ state: "hidden" });
  await page.keyboard.press("w");
  await page.getByRole("tab", { name: "Trending" }).and(page.locator('[aria-selected="true"]')).waitFor();
  await page.keyboard.press("s");
  await field.waitFor();
  assert.equal(await field.inputValue(), "", "the w was not typed into Search");
});

test("desktop: the header's money fits at every desktop width, and the Preset's balances stay on one line", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const actions = page.locator("[data-header-actions]:has([data-header-money])");
  await page.locator('[data-header-balance="ready"]').waitFor({ timeout: 30_000 });
  const balance = page.locator('[data-header-balance="ready"]');
  for (const width of [1920, 1600, 1599, 1512, 1440, 1280, 1024, 960, 900, 800, 761]) {
    await page.setViewportSize({ width, height: 900 });
    await assertEventually(() => actions.evaluate((box) => box.getBoundingClientRect().right <= window.innerWidth
      && document.documentElement.scrollWidth <= window.innerWidth), `the header's right side fits at ${width}px`);
    await assertEventually(async () => await balance.locator("[data-total]").isVisible()
      && await balance.locator("img").count() === 2
      && await balance.locator(".k-delta").isVisible()
      && /\d%/.test(await balance.locator(".k-delta").innerText()), `balance, move and token icons at ${width}px`);
    const pop = await openQuickBuySettings(page);
    const options = pop.getByRole("radio", { name: /^(SUI|USDC), balance / });
    await assertEventually(async () => await options.count() === 2, "both currency balances");
    const boxes = await options.evaluateAll((buttons) => buttons.map((button) => {
      const label = button.querySelector(":scope > span");
      const balance = label?.querySelector("span");
      if (!label?.firstChild || !balance) throw new Error("Missing currency label or balance");
      const symbol = new Range();
      symbol.selectNodeContents(label.firstChild);
      const ticker = symbol.getBoundingClientRect();
      const digits = balance.getBoundingClientRect();
      const outer = button.getBoundingClientRect();
      return { ticker: ticker.toJSON(), digits: digits.toJSON(), outer: outer.toJSON() };
    }));
    for (const { ticker, digits, outer } of boxes) {
      assert.ok(digits.left > ticker.right, `at ${width}px the balance follows the symbol`);
      assert.ok(digits.top < ticker.bottom && ticker.top < digits.bottom, `at ${width}px the text shares a line`);
      assert.ok(digits.right <= outer.right && ticker.left >= outer.left, `at ${width}px both values fit inside the option`);
    }
    await page.keyboard.press("Escape");
    await page.getByRole("heading", { name: "Buy preset", exact: true }).waitFor({ state: "hidden" });
    await page.locator("button[data-header-profile]:focus").waitFor();
    assert.ok(await balance.locator(":scope > svg").isVisible(), `portfolio drawer icon at ${width}px`);
    // Home keeps the external links in More and the sound controls together.
    await page.getByRole("button", { name: "More", exact: true }).click();
    const docs = page.getByRole("menuitem", { name: /^Docs\s*, opens in a new tab$/ });
    await docs.focus();
    assert.ok(await docs.evaluate((link) => document.activeElement === link), `Docs stays reachable at ${width}px`);
    await page.keyboard.press("Escape");
    await docs.waitFor({ state: "hidden" });
    assert.ok(await page.locator("[data-shell-dock]").evaluate(box => box.scrollWidth <= box.clientWidth), "dock fits at " + width);
  }
});

test("desktop: a huge ⚡ amount keeps the header in the window at the desktop breakpoint", async (t) => {
  const { page } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ amount: "999999999.999999", pay: "sui" })) },
  });
  await page.locator('[data-header-balance="ready"]').waitFor();
  assert.equal(await page.locator("[data-header-preset]").count(), 0);
  await page.setViewportSize({ width: 761, height: 900 });
  const actions = page.locator("[data-header-actions]:has([data-header-money])");
  await assertEventually(() => actions.evaluate((box) => box.getBoundingClientRect().right <= window.innerWidth
    && document.documentElement.scrollWidth <= window.innerWidth), "the narrow header fits");
  assert.ok(await page.locator("[data-shell-dock]").evaluate(box => box.scrollWidth <= box.clientWidth), "the long preset fits the dock");
  await openSwap(page);
  await page.getByRole("dialog", { name: "Swap", exact: true }).waitFor();
});

test("desktop: the ⚡ Preset's amount, pay coin and slippage reach the buy request", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes: Request[] = [];
  await home.page.route(/\/api\/social\/trades\/quote$/, (route) => {
    quotes.push(route.request());
    return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "e2e: nothing is sent" } } });
  });
  await home.row("AUG").waitFor();
  const pop = await openQuickBuySettings(home.page);
  const slippages = await pop.getByRole("radio", { name: /^Slippage/ }).evaluateAll((radios) => radios.map((radio) => radio.getAttribute("aria-label")));
  assert.deepEqual(slippages, ["Slippage 0.5%", "Slippage 1%", "Slippage 3%", "Slippage 5%"], "the menu stops at the 5% a quote accepts");
  // Slippage first: a preset amount closes the popover.
  await pop.getByRole("radio", { name: "Slippage 3%" }).click();
  // Presets are shares of the pay balance: a quarter of the stub's 140.1 SUI.
  await pop.getByRole("radio", { name: "25% of your SUI, 35.025 SUI" }).click();
  await pop.getByRole("heading", { name: "Buy preset", exact: true }).waitFor({ state: "hidden" });

  const buy = home.buyButton("AUG");
  await assertEventually(async () => /35\.025 SUI/.test((await buy.getAttribute("aria-label")) ?? ""), "a 35.025 SUI pill");
  // The pill floats in over the row's chart on hover, as on the board.
  await home.row("AUG").hover();
  await buy.click();
  await assertEventually(() => quotes.length > 0, "the buy's quote request");
  const body = quotes[0]!.postDataJSON() as { in_coin: string; amount_in: string; side: string; slippage_bps: number };
  assert.equal(body.side, "buy");
  assert.equal(body.amount_in, "35025000000", "35.025 SUI in atoms");
  assert.equal(short(body.in_coin), short(SUI_TYPE));
  assert.equal(body.slippage_bps, 300);
});

// Every coin pays with the chosen pay coin (a curve coin too), so each pay coin gets its own visit.
for (const [pay, currency, amount, balance] of [
  ["sui", "SUI", "200", "140.10"],
  ["usdc", "USDC", "50", "25.00"],
] as const) test(`desktop: Quick Buy offers another coin when ${currency} is short`, async (t) => {
  const { row } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ amounts: { sui: "200", usdc: "50" }, pay })) },
  });
  for (const [symbol, name] of [["MOON", "Paper Moon"], ["AUG", "August"]] as const) {
    const coin = row(symbol);
    await coin.hover();
    const buy = coin.getByRole("button", { name: `Quick buy ${amount} ${currency} of ${name}, paid with another coin. You have ${balance} ${currency}`, exact: true });
    await buy.waitFor({ timeout: 30_000 });
    assert.equal(await buy.innerText(), `Buy ${amount}`);
    assert.equal(await buy.getAttribute("data-unavailable"), null);
  }
});

test("desktop: sound downloads nothing until it is on, and a saved opt-in waits for the first click", async (t) => {
  const requested = (page: Page) => {
    const files: string[] = [];
    page.on("request", (request) => { if (request.url().includes("/audio/")) files.push(new URL(request.url()).pathname); });
    return files;
  };
  const muted = await openHome(t, { frame: "desktop" });
  const none = requested(muted.page);
  await muted.row("MOON").waitFor();
  const speaker = muted.page.getByRole("button", { name: "Sound", exact: true });
  await waitForDesktopToolbar(muted.page);
  await speaker.click();
  const menu = muted.page.getByRole("dialog", { name: "Sound", exact: true });
  const trades = menu.getByRole("switch", { name: "Trades and alerts" });
  await trades.and(muted.page.locator('[aria-checked="false"]')).waitFor();
  assert.deepEqual(none, [], "opening the menu fetches no sound");
  const file = muted.page.waitForResponse((response) => response.url().endsWith("/audio/blast-sounds.mp3"));
  await trades.click();
  assert.equal((await file).status(), 200);
  assert.deepEqual(none, ["/audio/blast-sounds.mp3"]);

  const saved = await openHome(t, { frame: "desktop", storage: { [FEEL_SOUND_KEY]: "true" } });
  const later = requested(saved.page);
  const waiting = saved.page.getByRole("button", { name: "Sound", exact: true }).and(saved.page.locator('[aria-description="Sound starts with your next click"]'));
  await waiting.waitFor();
  assert.deepEqual(later, []);
  await saved.page.locator("body").press("Shift");
  await saved.page.locator('[aria-label="Sound"][aria-description="Sound on"]').waitFor();
  assert.deepEqual(later, ["/audio/blast-sounds.mp3"]);
});

test("desktop: More keeps feedback and external links while Sound and service status stay on the rail", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  const page = home.page;
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "More" }).click();
  const more = page.getByRole("menu", { name: "More" });
  for (const [name, href] of [
    ["Docs", "https://docs.blast.fun/"],
    ["How Blast works", "https://map.blast.fun/"],
    ["X", "https://x.com/blastdotfun"],
    ["Telegram", "https://t.me/blastdofun"],
  ]) {
    const link = more.getByRole("menuitem", { name: new RegExp("^" + name) });
    assert.equal(await link.getAttribute("target"), "_blank", `${name} opens in a new tab`);
    assert.equal(await link.getAttribute("href"), href);
  }
  assert.equal(await more.getByRole("menuitem", { name: /Sound|Service status/ }).count(), 0);
  await more.getByRole("menuitem", { name: "Send feedback" }).waitFor();
  await page.keyboard.press("Escape");
  await moreButton(page).and(page.locator(":focus")).waitFor();
  const status = page.getByRole("button", { name: "Service status: Services online" });
  await status.press("Enter");
  await page.getByRole("heading", { name: "Service status", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await status.and(page.locator(":focus")).waitFor();
  assert.equal(await page.locator("[data-shell-dock] button").count(), 0);
});

test("desktop: guests can use Hotkeys and Theme from settings and Feedback from More", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  const page = home.page;
  const rail = page.getByRole("navigation", { name: "Primary" });
  const dock = page.locator('footer[aria-label="Trading dock"]');
  const settings = page.getByRole("button", { name: "Home settings" });
  const hotkeys = page.getByRole("menuitem", { name: "Keyboard shortcuts" });
  await settings.waitFor();
  await settings.click();
  await hotkeys.waitFor();
  await settings.click();
  await hotkeys.waitFor({ state: "hidden" });
  assert.equal(await dock.count(), 0, "a guest has nothing to put in the dock");
  // Trade has Swap's place in a build with the trade page.
  const built = await rail.getByRole("link", { name: "Portfolio", exact: true }).count() > 0;
  const swap = built ? rail.getByRole("link", { name: "Portfolio", exact: true }) : rail.getByRole("button", { name: "Swap" });
  const initial = await rail.boundingBox();
  await swap.hover();
  await swap.focus();
  assert.equal(await swap.getAttribute("title"), built ? "Portfolio (C)" : "Swap (S)");
  assert.deepEqual(await rail.boundingBox(), initial);
  assert.equal(await rail.getAttribute("data-open"), null);
  await rail.getByRole("button", { name: "Service status: Services online" }).waitFor();
  const actions = rail.locator(":is(a,button)[aria-label]:visible");
  assert.deepEqual(await actions.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))), [
    "Home", built ? "Portfolio" : "Swap", "Leaderboard", "More", "Search", "Sound", "Service status: Services online",
  ]);
  assert.equal(await rail.getByRole("link", { name: "Home", exact: true }).getAttribute("href"), "/");
  assert.equal(await page.locator("[data-header-actions]").getByRole("link", { name: "Signals" }).getAttribute("href"), "/notifications");

  assert.equal(await page.getByRole("link", { name: "Launch", exact: true }).getAttribute("href"), "/launch");
  // A guest ends on Sign in in the header, never on the account skeleton.
  const account = page.locator('[data-header-account="guest"]:visible');
  await account.getByRole("link", { name: "Sign in", exact: true }).waitFor({ timeout: 30_000 });
  assert.equal(await account.getAttribute("data-header-account"), "guest");
  assert.equal(await account.locator("[data-header-wallet], [data-header-profile]").count(), 0, "no account skeleton is left beside Sign in");

  assert.equal(await account.getByRole("button", { name: "Preferences" }).count(), 0);
  await settings.click();
  await page.getByRole("menuitem", { name: "Theme", exact: true }).click();
  await page.getByRole("button", { name: "Night Owl", exact: true }).click();
  await page.keyboard.press("Escape");
  const signIn = account.getByRole("link", { name: "Sign in", exact: true });
  const launch = account.getByRole("link", { name: "Launch", exact: true });
  const paint = (button: Locator) => button.evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.backgroundColor, css.color, css.backgroundImage];
  });
  await assertEventually(async () => (await paint(signIn))[0] === "rgb(130, 217, 250)", "Sign in uses Night Owl");
  assert.notDeepEqual(await paint(signIn), await paint(launch));
  await settings.click();
  assert.equal(await hotkeys.getAttribute("aria-keyshortcuts"), "Shift+?");
  await hotkeys.click();
  const guide = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  await guide.waitFor();
  assert.equal(await guide.getByRole("button", { name: /^SUI \/ USDC hotkey/ }).count(), 0);
  await guide.getByRole("button", { name: "Shortcuts hotkey, ?. Change" }).click();
  await page.keyboard.press("h");
  await guide.getByRole("button", { name: "Shortcuts hotkey, H. Change" }).waitFor();
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await settings.click();
  assert.equal(await hotkeys.getAttribute("aria-keyshortcuts"), "H");
  await page.keyboard.press("Escape");
  await moreButton(page).click();
  await page.getByRole("menuitem", { name: "Send feedback" }).click();
  await page.getByRole("dialog", { name: "Send feedback" }).waitFor();
});

test("desktop: signed-in traders can open Hotkeys from the account menu by keyboard", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  await page.locator('[data-shell-desk-header] [data-header-account="signed-in"]').waitFor({ timeout: 30_000 });
  await page.locator("button[data-header-profile]:visible").press("Enter");
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  await dialog.getByRole("button", { name: "Launches hotkey, Q. Change" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
});

test("desktop: tab order moves by keys and is saved", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await waitForDesktopToolbar(home.page);
  await home.row("MOON").waitFor();
  const page = home.page;
  await page.keyboard.press("d");
  const pop = page.getByRole("dialog", { name: "Display" });
  await pop.getByRole("button", { name: "Move Launches, position 1 of 3" }).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await pop.getByRole("button", { name: "Move Launches, position 2 of 3" }).waitFor();
  await page.keyboard.press("Escape");
  const order = async () => (await page.getByRole("tab").allInnerTexts()).map((text) => text.replace(/\s+\S$/, "").trim()).join(" ");
  let last = "";
  const moved = async () => (last = await order()).startsWith("Trending Launches");
  await assertEventually(moved, () => `Trending first; tabs are ${last}`);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForDesktopToolbar(home.page);
  await page.getByRole("tab").first().waitFor();
  await assertEventually(moved, () => `Trending first after a reload; tabs are ${last}`);

  await page.locator("body").press("?");
  const shortcuts = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  const reset = shortcuts.getByRole("button", { name: "Reset", exact: true });
  const trending = shortcuts.getByRole("button", { name: "Trending hotkey, Q. Change" });
  await trending.waitFor();
  assert.equal(await reset.getAttribute("aria-disabled"), "true");
  await trending.click();
  await page.keyboard.press("a");
  await shortcuts.getByRole("button", { name: "Trending hotkey, A. Change" }).waitFor();
  await reset.click();
  await trending.waitFor();
  await shortcuts.getByRole("button", { name: "Launches hotkey, W. Change" }).waitFor();
  assert.equal(await reset.getAttribute("aria-disabled"), "true");
});

test("desktop: List and Grid switch the view and the choice is kept", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await waitForDesktopToolbar(home.page);
  await home.row("MOON").waitFor();
  await home.page.getByRole("radio", { name: "Grid" }).click();
  await home.page.getByRole("radio", { name: "Grid" }).and(home.page.locator('[aria-checked="true"]')).waitFor();
  await home.page.reload({ waitUntil: "domcontentloaded" });
  await waitForDesktopToolbar(home.page);
  await home.page.getByRole("radio", { name: "Grid" }).and(home.page.locator('[aria-checked="true"]')).waitFor();
});

test("desktop: matte toolbar, aligned utilities and a single theme toggle", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await waitForDesktopToolbar(page);
  const dock = page.locator('footer[aria-label="Trading dock"]');
  const toolbar = page.locator(".hm-lhd");
  assert.equal(await dock.getByRole("button", { name: "Theme" }).count(), 0);
  assert.equal(await page.locator('nav[aria-label="Primary"][data-open]').count(), 0);
  const items = toolbar.locator('[aria-label="Filter launches"] button, .hm-srch, [aria-label="View"], [aria-label="Home lists"]');
  const faces = await items.evaluateAll(nodes => nodes.map(node => {
    const { backgroundColor, backgroundImage, borderRadius } = getComputedStyle(node);
    return { backgroundColor, backgroundImage, borderRadius };
  }));
  assert.equal(faces.length, 5);
  const [tabs, positions, following, search, view] = faces;
  assert.deepEqual(positions, following);
  assert.equal(view.backgroundColor, tabs.backgroundColor);
  assert.ok(faces.every((face) => face.borderRadius === tabs.borderRadius));
  assert.equal(search.backgroundImage, "none");
  assert.notEqual(search.backgroundColor, positions.backgroundColor);

  await page.keyboard.press("a");
  await page.getByRole("menu", { name: "Home settings" }).waitFor();
  assert.equal(await page.getByRole("menuitem", { name: "Theme", exact: true }).count(), 1);
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).waitFor();
});

test("desktop: List and Grid match the Home toolbar control height and corners", async (t) => {
  const { page, context } = await openHome(t, { frame: "desktop", reducedMotion: true });
  const toolbar = page.locator(".hm-lhd");
  const controls = toolbar.locator('[aria-label="Home lists"], button:has-text("Top 10"), .hm-srch, [aria-label="View"]');
  await toolbar.waitFor();

  for (const width of [1414, 1054, 768]) {
    await page.setViewportSize({ width, height: 900 });
    const frames = await controls.evaluateAll((elements) => elements.map((element) => {
      const { height, top, left, right } = element.getBoundingClientRect();
      return { height, top, left, right, radius: getComputedStyle(element).borderTopLeftRadius };
    }));
    // The top-level tabs, Top 10, Search and List/Grid share one frame size.
    assert.equal(frames.length, 4);
    assert.ok(frames.every(({ height }) => height === 40));
    assert.equal(frames[0].radius, frames[1].radius);
    assert.ok(frames.slice(1).every(({ radius }) => radius === frames[1].radius));
    assert.ok(frames.every(({ left, right }) => left >= 0 && right <= width));
    const sameRow = width === 1414 ? frames : frames.slice(2);
    assert.ok(sameRow.every(({ top }) => top === sameRow[0].top));
  }

  const session = await context.newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  assert.ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches));
  const touchHeights = await controls.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  assert.deepEqual(touchHeights, [44, 44, 44, 44]);
});

test("desktop: Launches grid keeps market cap, social links, bonding and charts visible", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  await page.getByRole("radio", { name: "Grid" }).click();

  // New: the Trending card layout, its stat rows under the market cap and no bonding bar.
  const pico = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^Pico, PICO,/ }) });
  await pico.waitFor();
  assert.ok((await pico.innerText()).includes("$6.7K"), "the rolling digits show the market cap");
  await pico.getByRole("link", { name: /\b\d+ holders\b/ }).waitFor();
  await pico.locator("[data-holder-count]").waitFor();
  assert.equal(await pico.getByRole("link", { name: "Pico website" }).getAttribute("href"), "https://pico.example");
  await pico.getByRole("link", { name: "Pico website" }).click({ trial: true });
  await pico.getByRole("link", { name: "Pico on X" }).click({ trial: true });
  assert.equal(await pico.locator("progress").count(), 0);
  const [image, x, telegram] = await Promise.all([
    pico.locator(".gc-img").boundingBox(),
    pico.getByRole("link", { name: "Pico on X" }).boundingBox(),
    pico.getByRole("link", { name: "Pico on Telegram" }).boundingBox(),
  ]);
  assert.ok(image && x && telegram && Math.abs(image.width - image.height) <= 1, "the picture is square");
  assert.ok(x.y > image.y + image.height && Math.abs(x.y - telegram.y) <= 1, "the links share the ticker line under the picture");

  // Bonding: the bonding curve's bar and its percent under the market cap.
  await page.getByRole("radiogroup", { name: "Lane" }).getByRole("radio", { name: "Bonding" }).click();
  const graduating = page.getByRole("listitem").filter({ has: page.locator("progress") }).first();
  await graduating.getByText("Bonding curve", { exact: true }).waitFor();
  const [picture, track] = await Promise.all([graduating.locator(".gc-img").boundingBox(), graduating.locator("progress").boundingBox()]);
  assert.ok(picture && track && track.y > picture.y + picture.height && track.height === 6);

  await page.getByRole("radiogroup", { name: "Lane" }).getByRole("radio", { name: "Graduated" }).click();
  const august = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^August, AUG,/ }) });
  await august.locator("svg.k-spark").waitFor();
  assert.equal(await august.locator("progress").count(), 0);

  await page.locator("body").press("/");
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  await search.waitFor();
  const scrim = page.locator(".k-scrim").filter({ visible: true });
  await scrim.waitFor();
  await assertEventually(async () => {
    const dialog = await search.boundingBox();
    const backdrop = await scrim.boundingBox();
    if (!dialog || !backdrop) return false;
    return Math.abs(dialog.x + dialog.width / 2 - backdrop.x - backdrop.width / 2) <= 1
      && Math.abs(dialog.y + dialog.height / 2 - backdrop.y - backdrop.height / 2) <= 1;
  }, "Search centered on the backdrop");

  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Trending" }).click();
  const trending = page.getByRole("list", { name: /^Trending coins, / });
  const trendingPico = trending.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^Pico, PICO,/ }) });
  await trendingPico.getByRole("link", { name: "Pico website" }).waitFor();
  await trendingPico.locator("[data-holder-count]").waitFor();
  const trendingAugust = trending.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^August, AUG,/ }) });
  // The picture card draws its chart over the picture, with no window label beside it.
  await trendingAugust.locator(".gc-img svg.k-spark").waitFor();
});

for (const { width, theme } of [{ width: 1054, theme: "light" }, { width: 1440, theme: "dark" }] as const) {
  test(`desktop: Launches grid pins the lane switch under the toolbar (${width}px, ${theme})`, async (t) => {
    const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true, theme });
    await page.setViewportSize({ width, height: 560 });
    // A root size other than 16px: the pin must follow the toolbar's 64px, not a rem guess.
    await page.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
    await row("MOON").waitFor();
    await page.getByRole("radio", { name: "Grid" }).click();
    const lanes = page.getByRole("radiogroup", { name: "Lane" });
    await lanes.waitFor();
    const otherLanes = lanes.locator('button[aria-checked="false"]:enabled');
    assert.deepEqual(await otherLanes.evaluateAll(buttons => buttons.map(button => getComputedStyle(button).opacity)), ["1", "1"]);
    const panel = page.getByRole("tabpanel", { name: "Launches" });
    const toolbarBottom = async () => {
      const box = await page.locator(".hm-lhd").boundingBox();
      assert.ok(box);
      return box.y + box.height;
    };
    const deep = async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await assertEventually(async () => await page.evaluate(() => window.scrollY > 200), "the coin grid has scrolled");
    };

    await deep();
    await assertEventually(async () => {
      const bar = await panel.locator(".gc-tabs").boundingBox();
      return !!bar && Math.abs(bar.y - await toolbarBottom()) <= 1;
    }, "the lane switch is pinned flush under the toolbar");

    // The pinned switch is solid: its own control is hit, no card is hit through its empty right side, and it
    // paints the opaque page colour (a hit test alone passes for a transparent box).
    const hits = await lanes.evaluate((group) => {
      const strip = group.closest<HTMLElement>(".gc-tabs")!;
      const bar = strip.getBoundingClientRect();
      const own = group.getBoundingClientRect();
      const at = (x: number, y: number) => document.elementFromPoint(x, y);
      const probe = strip.appendChild(document.createElement("span"));
      probe.style.background = "var(--bg)";
      const page = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return {
        control: group.contains(at(own.x + own.width / 2, own.y + own.height / 2)),
        strip: at(bar.right - 4, bar.y + bar.height / 2)?.closest(".gc") ?? null,
        paint: getComputedStyle(strip).backgroundColor,
        page,
      };
    });
    assert.equal(hits.control, true, "the lane control is on top where it is pinned");
    assert.equal(hits.strip, null, "no card shows through the pinned switch");
    assert.equal(hits.paint, hits.page, "the pinned switch paints the page colour");
    assert.match(hits.paint, /^rgb\(/, `the pinned switch is opaque (${hits.paint})`);

    // Tabbing out of the pinned switch into the cards lands below the pinned toolbar and switch, not under them.
    // The window is tall enough to hold a card between the pinned bars and the dock: 540px of card at a 20px root.
    await page.setViewportSize({ width, height: 1100 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await lanes.getByRole("radio", { name: "New" }).focus();
    await page.keyboard.press("Tab");
    await assertEventually(async () => await page.evaluate(() => {
      const card = document.activeElement?.closest(".gc");
      const bar = document.querySelector(".gc-tabs");
      return !!card && !!bar && card.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom - 1;
    }), "the card Tab reaches shows below the pinned switch");

    // A card already inside the window but 10px under the pinned switch: Tab onto it from the card before. The
    // card's scroll-margin is cleared, as an engine that skips it there would, so only the page's own correction
    // can bring the card out from under the switch. The start control is focused first and its own correction
    // (focus after a Tab counts as keyboard focus) is let settle; only then is the card placed, since scrolling
    // fires no focus event.
    const under = await panel.evaluate(async (node) => {
      const bar = node.querySelector(".gc-tabs")!;
      const cards = [...node.querySelectorAll<HTMLElement>(".gc:not([inert])")];
      const card = cards[1];
      if (!card) return null;
      for (const control of card.querySelectorAll<HTMLElement>("a, button")) control.style.scrollMarginTop = "0px";
      for (const control of [...cards[0]!.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")].reverse()) {
        control.focus({ preventScroll: true });
        if (document.activeElement === control) break;
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      // Where the switch's bottom sits once pinned: directly under the pinned toolbar.
      const toolbar = document.querySelector<HTMLElement>(".hm-lhd")!;
      const pinnedBottom = parseFloat(getComputedStyle(toolbar).top) + toolbar.getBoundingClientRect().height + bar.getBoundingClientRect().height;
      window.scrollBy({ top: card.getBoundingClientRect().top - (pinnedBottom - 10), behavior: "instant" });
      const gap = card.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
      return { gap, inside: card.getBoundingClientRect().bottom < window.innerHeight };
    });
    assert.ok(under && under.gap < -5 && under.gap > -15 && under.inside, `the second card sits about 10px under the pinned switch, inside the window (${JSON.stringify(under)})`);
    await page.keyboard.press("Tab");
    await assertEventually(async () => await panel.evaluate((node) => {
      const card = node.querySelectorAll(".gc:not([inert])")[1]!;
      const bar = node.querySelector(".gc-tabs")!.getBoundingClientRect();
      return document.activeElement?.closest(".gc") === card && card.getBoundingClientRect().top >= bar.bottom;
    }), "Tab onto a card under the pinned switch brings it out below the switch");

    // The same for a control lower in a card (its copy button), in the short window: only that control is
    // measured, so the page scrolls just enough to clear the switch instead of moving the whole card down past it.
    await page.setViewportSize({ width, height: 560 });
    const copyUnder = await panel.evaluate(async (node) => {
      const bar = node.querySelector(".gc-tabs")!;
      const card = node.querySelectorAll<HTMLElement>(".gc:not([inert])")[2];
      const copy = card?.querySelector<HTMLElement>('button[aria-label^="Copy"]');
      if (!card || !copy) return null;
      // The control Tab leaves from: the nearest one before the copy button that takes focus (the quick buy
      // can be hidden until hover).
      const controls = [...card.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      const before = controls.slice(0, controls.indexOf(copy)).reverse();
      if (!before.length) return null;
      copy.style.scrollMarginTop = "0px";
      for (const control of before) {
        control.focus({ preventScroll: true });
        if (document.activeElement === control) break;
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const toolbar = document.querySelector<HTMLElement>(".hm-lhd")!;
      const pinnedBottom = parseFloat(getComputedStyle(toolbar).top) + toolbar.getBoundingClientRect().height + bar.getBoundingClientRect().height;
      window.scrollBy({ top: copy.getBoundingClientRect().top - (pinnedBottom - 10), behavior: "instant" });
      return copy.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    });
    assert.ok(copyUnder !== null && copyUnder < -5 && copyUnder > -15, `the third card's copy button sits about 10px under the pinned switch (${copyUnder})`);
    await page.keyboard.press("Tab");
    const copyState = () => panel.evaluate((node) => {
      const copy = node.querySelectorAll(".gc:not([inert])")[2]!.querySelector('button[aria-label^="Copy"]')!;
      const bar = node.querySelector(".gc-tabs")!.getBoundingClientRect();
      const box = copy.getBoundingClientRect();
      return { focused: document.activeElement === copy, active: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
        below: box.top - bar.bottom, bottom: box.bottom, height: window.innerHeight };
    });
    let copyLast: Awaited<ReturnType<typeof copyState>> | null = null;
    await assertEventually(async () => {
      const state = copyLast = await copyState();
      return state.focused && state.below >= 0 && state.below <= 17 && state.bottom <= state.height;
    }, () => `Tab onto a copy button under the pinned switch scrolls just enough to show it below the switch (${JSON.stringify(copyLast)})`);

    // Picking a lane while pinned starts the new lane at its first card.
    await deep();
    await lanes.getByRole("radio", { name: "Graduated" }).click();
    await page.getByRole("list", { name: "Graduated", exact: true }).waitFor();
    await assertEventually(async () => await panel.evaluate((node) => {
      const bar = node.querySelector(".gc-tabs")!.getBoundingClientRect();
      const first = node.querySelector(".gc")?.getBoundingClientRect();
      return !!first && first.top >= bar.bottom - 1 && first.top < window.innerHeight;
    }), "the Graduated lane opens at its first card, below the switch");

    // The pinned grid switch leaves with the cards. The compact list keeps the selected lane.
    await page.getByRole("radio", { name: "List" }).click();
    await panel.locator(".gc-tabs").waitFor({ state: "detached" });
    // Three lanes fit side by side at 1440px, so only the narrow list still has a lane to pick.
    if (width < 1440) await lanes.getByRole("radio", { name: "Graduated", checked: true }).waitFor();
    else assert.equal(await panel.locator(".lane-hd").filter({ visible: true }).count(), 3);
    await panel.getByRole("heading", { name: "Graduated" }).waitFor();
    await page.setViewportSize({ width: 1920, height: 900 });
    await lanes.waitFor({ state: "hidden" });
  });
}

test("desktop: Theses switch from a list to a multi-column grid", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  await page.getByRole("tab", { name: "Theses" }).click();
  const posts = page.getByRole("tabpanel", { name: "Theses" }).locator(".hp");
  await posts.nth(1).waitFor();
  // The live list replaces the server's rows once: measure after it.
  await assertEventually(async () => {
    const firstInList = await posts.nth(0).boundingBox();
    const secondInList = await posts.nth(1).boundingBox();
    return !!firstInList && !!secondInList && firstInList.x === secondInList.x && firstInList.y < secondInList.y;
  }, "the theses stand one under the other in the list");
  await page.getByRole("radio", { name: "Grid" }).click();
  await assertEventually(async () => {
    const firstInGrid = await posts.nth(0).boundingBox();
    const secondInGrid = await posts.nth(1).boundingBox();
    return !!firstInGrid && !!secondInGrid && firstInGrid.x < secondInGrid.x && firstInGrid.y === secondInGrid.y;
  }, "the theses stand side by side in the grid");
});

test("desktop: Trending gets new holder counts from a migrated coin's live pool", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
  await row("MOON").waitFor();
  await live({ scope: "home_lanes" });
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const table = page.getByRole("table", { name: /^Trending coins/ });
  const holders = table.getByRole("row").filter({ has: page.getByRole("link", { name: "August", exact: true }) }).locator(".tr-hold");
  await holders.locator("[data-holder-change]").waitFor();
  // August joins the stream with the second page of the read: a tick before its pool is live is lost.
  await live({ scope: `pool:${poolOf(COINS.AUG!)}` });
  await stub.tick({ symbol: "AUG", holders: 52 });
  await holders.locator('[data-holder-change="12"][title="12 more holders over 5 minutes"]').waitFor();
  await holders.getByText("52 holders", { exact: true }).waitFor({ state: "attached" });
});

test("desktop: Trending drops a migrated coin's holder count when its snapshot goes, and rebaselines when it returns", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
  await row("MOON").waitFor();
  await live({ scope: "home_lanes" });
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const table = page.getByRole("table", { name: /^Trending coins/ });
  const holders = table.getByRole("row").filter({ has: page.getByRole("link", { name: "August", exact: true }) }).locator(".tr-hold");
  await live({ scope: `pool:${poolOf(COINS.AUG!)}` });
  await stub.tick({ symbol: "AUG", holders: 52 });
  await holders.locator('[data-holder-change="12"]').waitFor();
  await stub.tick({ symbol: "AUG", capPct: 0, holderSnapshot: "unavailable" });
  await holders.locator("[data-holder-change]").waitFor({ state: "hidden" });
  // Empty, not a loading placeholder: no count, no change, nothing inside the cell.
  await assertEventually(async () => await holders.locator("*").count() === 0, "the holders cell is empty");
  await stub.tick({ symbol: "AUG", capPct: 0, holders: 60, holderSnapshot: "reinstalled" });
  await holders.getByText("60 holders", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await holders.locator("[data-holder-change]").count(), 0, "a reinstalled snapshot needs a fresh baseline");
});

test("desktop: legacy Launches lanes still show a migrated coin's live holders and volume", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop", reducedMotion: true, legacyLaneMetrics: true });
  await page.getByRole("radio", { name: "Grid" }).click();
  await page.getByRole("radiogroup", { name: "Lane" }).getByRole("radio", { name: "Graduated" }).click();
  const august = row("AUG");
  await august.getByRole("link", { name: /\b540 holders\b/ }).waitFor();
  await live({ scope: "home:graduated" });
  await live({ scope: `pool:${poolOf(COINS.AUG!)}` });

  await stub.tick({ symbol: "AUG", holders: 552, volume: 8_888, capPct: 0 });
  await august.getByRole("link", { name: /\b552 holders\b/ }).waitFor();
  await august.getByTitle("24h volume: $8.9K", { exact: true }).waitFor();
});

test("desktop: Trending displays five-minute DEX volume and discloses partial coverage", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop", autoTicker: false, reducedMotion: true });
  await row("MOON").waitFor();
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const table = page.getByRole("table", { name: /^Trending coins/ });
  const august = table.getByRole("row").filter({ has: page.getByRole("link", { name: "August", exact: true }) });
  await august.waitFor();
  await live({ scope: `pool:${poolOf(COINS.AUG!)}` });
  await stub.tick({ symbol: "AUG", recentVolume: { usd: "14.25", usd_complete: false } });
  await august.getByTitle(/^\$14\.25 priced subtotal of the volume/).filter({ visible: true }).waitFor();
  await stub.tick({ symbol: "AUG", recentVolume: { usd: "39", usd_complete: true } });
  await august.getByTitle(/^\$39 volume from the first full minute/).filter({ visible: true }).waitFor();
});

test("desktop: Trending quick actions stay beside the coin name and Quick Buy sends its quote", async (t) => {
  const { page, context, row: launchRow } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    reducedMotion: true,
    cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ amount: "2", pay: "sui" })) },
  });
  const quotes: Request[] = [];
  await page.route(/\/api\/social\/trades\/quote$/, (route) => {
    quotes.push(route.request());
    return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "e2e: nothing is sent" } } });
  });
  await launchRow("AUG").waitFor();
  await waitForPress(page);
  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  const table = page.getByRole("table", { name: /^Trending coins/ });
  const buy = table.getByRole("button", { name: "Quick buy 2 SUI of August", exact: true });
  await buy.waitFor();
  const row = buy.locator('xpath=ancestor::*[@role="row"][1]');
  const coin = row.getByRole("link").first();
  const opacity = () => buy.evaluate((button) => getComputedStyle(button.parentElement!).opacity);
  assert.equal(await table.getByRole("columnheader", { name: "Buy", exact: true }).count(), 0);

  for (const width of [761, 960, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await buy.evaluate((button) => {
      const title = button.closest(".k-row-title")!;
      const cell = title.closest('[role="cell"]')!.getBoundingClientRect();
      const link = title.querySelector("a")!.getBoundingClientRect();
      const body = button.getBoundingClientRect();
      const sell = title.querySelector('button[aria-label="Sell August"]')!.getBoundingClientRect();
      const surface = button.closest('[role="row"]')!.getBoundingClientRect();
      const content = button.firstElementChild!.getBoundingClientRect();
      return {
        besideName: body.left >= link.right && Math.abs(body.top + body.height / 2 - link.top - link.height / 2) <= 1,
        fitsCell: body.right <= cell.right + 1,
        // With a mouse Sell has its own place under Buy, beside the byline, so the name keeps its room (#1171).
        sellUnderBuy: Math.abs(sell.top - body.bottom - 4) <= 1 && sell.height === body.height && sell.right <= cell.right + 1 && sell.bottom <= surface.bottom,
        padding: Math.min(content.left - body.left, body.right - content.right),
        rowInset: Math.min(body.top - surface.top, surface.bottom - sell.bottom),
      };
    });
    assert.ok(layout.besideName && layout.fitsCell, `the button stays on the coin name line at ${width}px`);
    assert.ok(layout.sellUnderBuy, `Sell fits under Buy at ${width}px`);
    assert.ok(layout.rowInset >= 1, `Buy and Sell stay inside the row highlight at ${width}px`);
    assert.ok(layout.padding >= 7, `the button content has padding on both sides at ${width}px`);
  }

  await page.mouse.move(0, 0);
  assert.equal(await opacity(), "0", "the idle mouse row reserves space for the hidden action");
  const idleRow = await row.boundingBox();
  const idleCoin = await coin.boundingBox();
  await row.hover();
  assert.equal(await opacity(), "1", "hover reveals the actions");
  assert.equal(await table.getByRole("button", { name: "Sell Sun", exact: true })
    .evaluate((button) => getComputedStyle(button.parentElement!).opacity), "0", "the other coin's actions stay hidden");
  assert.deepEqual(await row.boundingBox(), idleRow);
  assert.deepEqual(await coin.boundingBox(), idleCoin);

  await page.mouse.move(0, 0);
  await coin.focus();
  assert.equal(await opacity(), "1", "keyboard focus reveals the action");
  await page.getByRole("tab", { name: "Trending", exact: true }).focus();
  const touch = await context.newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  assert.equal(await opacity(), "1", "touch can see the action before tapping");
  const touchBox = await buy.boundingBox();
  assert.ok(touchBox && touchBox.width >= 44 && touchBox.height >= 44);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await touch.detach();
  await coin.focus();
  await buy.click();
  await assertEventually(() => quotes.length === 1, "one Quick Buy quote");
  const body = quotes[0]!.postDataJSON() as { in_coin: string; amount_in: string; side: string };
  assert.equal(body.side, "buy");
  assert.equal(body.amount_in, "2000000000");
  assert.equal(short(body.in_coin), short(SUI_TYPE));
});

test("desktop: Trending's timeframe changes the read and reaching the list end raises its limit", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  const asked = homeReads(home.page);
  await home.row("MOON").waitFor();
  await home.page.getByRole("tab", { name: "Trending" }).click();
  const table = home.page.getByRole("table", { name: /^Trending coins/ });
  await table.waitFor({ timeout: 15_000 });
  assert.ok(asked.some((query) => windowOf(query) === "24h" && query.get("limit") === "12"),
    `initial 24 h read at 12 rows; asked ${asked.map(String).join(" | ")}`);

  await table.getByRole("cell", { name: /^\d+ holders$/ }).first().waitFor();

  // The column header controls the order of the visible table.
  await table.getByRole("button", { name: /^Sort by market cap/ }).click();
  await table.getByRole("columnheader", { name: /market cap/i }).and(home.page.locator(':not([aria-sort="none"])')).waitFor();

  const askedForMore = () => asked.some((query) => windowOf(query) === "24h" && query.get("limit") === "22");
  if (!askedForMore()) {
    await home.page.getByText("Loading more coins", { exact: true }).locator("..").scrollIntoViewIfNeeded();
  }
  await assertEventually(askedForMore, "a 22-row read");

  await home.page.getByRole("radiogroup", { name: "Timeframe" }).getByRole("radio", { name: "1 hour" }).click();
  await assertEventually(() => asked.some((query) => windowOf(query) === "1h" && query.get("limit") === "12"), () => `a 1 h read at 12 rows; asked ${asked.map(String).join(" | ")}`);
  await home.page.getByRole("table", { name: "Trending coins, 1 hour" }).waitFor();
});

test("desktop: Trending's Following chip asks a signed-out visitor to sign in", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
  const chip = home.page.getByRole("button", { name: "Following, sign in first", exact: true });
  assert.equal(await chip.getAttribute("aria-pressed"), "false");
  await chip.click();
  // The sign-in sheet when the shell has one, else the sign-in page: both head "Join Blast".
  // The page may compile on first visit under next dev, hence the longer wait.
  await home.page.getByRole("heading", { name: "Join Blast" }).waitFor({ timeout: 30_000 });
});

test("desktop: Trending's Following chip lists the coins the people you follow traded", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.row("MOON").waitFor();
  await home.page.getByRole("tab", { name: "Trending", exact: true }).click();
  const panel = home.page.getByRole("tabpanel", { name: "Trending" });
  // Pico is on Trending, and nobody you follow traded it.
  const pico = panel.getByRole("link", { name: "Pico", exact: true });
  await pico.first().waitFor();
  await home.page.getByRole("button", { name: "Following", exact: true }).click();
  await home.page.getByRole("button", { name: "Following", pressed: true }).waitFor();
  for (const name of ["Paper Moon", "Snowball", "August"]) await panel.getByRole("link", { name, exact: true }).first().waitFor({ timeout: 15_000 });
  await assertEventually(async () => await pico.count() === 0, "Pico leaves the followed list");
});

test("desktop: the account menu includes display preferences and feedback opens from More", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.row("MOON").waitFor();
  await home.page.locator('[data-shell-desk-header] [data-header-account="signed-in"]').waitFor({ timeout: 30_000 });
  await home.page.getByRole("button", { name: /^Account, active wallet:/ }).click();
  const menu = home.page.getByRole("menu", { name: "Account" });
  await menu.waitFor();
  assert.match(await menu.getByRole("menuitem", { name: "Profile" }).getAttribute("href") ?? "", /^\/@/);
  await menu.getByRole("menuitemradio", { checked: true }).waitFor();
  for (const name of ["Settings", "Display", "Theme", "Keyboard shortcuts", "Home guide", "Buy preset", "Log out"]) {
    await menu.getByRole("menuitem", { name, exact: true }).waitFor();
  }
  assert.equal(await menu.getByRole("menuitem", { name: "Vesting" }).count(), 0);
  assert.equal(await home.page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Your profile" }).count(), 0);
  await home.page.keyboard.press("Escape");
  await moreButton(home.page).click();
  await home.page.getByRole("menuitem", { name: "Send feedback" }).click();
  await home.page.getByRole("dialog", { name: "Send feedback" }).waitFor();
});

test("desktop: the dock keeps its full width through a cold wallet reload", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const ready = page.locator('[data-header-balance="ready"]');
  await ready.waitFor();
  await page.addInitScript(() => {
    const widths = new Set<number>();
    Reflect.set(window, "__dockWidths", widths);
    function sample() {
      const dock = [...document.querySelectorAll<HTMLElement>("[data-shell-dock], [data-dock-pending]")].find(el => el.getClientRects().length);
      if (dock?.offsetWidth) widths.add(dock.offsetWidth);
      if (!document.querySelector('[data-header-balance="ready"]')) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready.waitFor();
  const dock = page.locator("[data-shell-dock]");
  const width = await dock.evaluate(el => el.getBoundingClientRect().width);
  const widths: number[] = await page.evaluate(() => Array.from(Reflect.get(window, "__dockWidths")));
  assert.ok(widths.length && widths.every(value => Math.abs(value - width) <= 1), `dock widths on reload: ${widths} → ${width}`);
  assert.equal(await dock.locator("[aria-busy=true]").count(), 0);
});

for (const [amount, waits] of [["2", true], ["0.5", false]] as const) {
  test(`desktop: a row's Buy of ${amount} SUI ${waits ? "waits before its tip" : "does not name its amount, so its tip comes at once"}`, async (t) => {
    const { page, row, buyButton } = await openHome(t, {
      frame: "desktop", signedIn: true,
      cookies: { [APP_HOME_PREFS_COOKIE]: encodeURIComponent(JSON.stringify({ amount, pay: "sui" })) },
    });
    // While the wallet loads, Buy explains the wait and its tip is quick at any amount.
    await page.locator('[data-header-balance="ready"]:visible').waitFor();
    // The second row's tip follows an open one, which must not make it answer at once.
    for (const symbol of ["QUILL", "TIDE"]) {
      // The row's middle can already be under its Buy.
      await row(symbol).hover({ position: { x: 24, y: 24 } });
      const buy = buyButton(symbol).and(page.locator(":not([data-unavailable])"));
      await buy.waitFor();
      await buy.evaluate((button) => {
        const seen = { at: 0, tip: 0 };
        Reflect.set(window, "__tip", seen);
        button.addEventListener("pointerenter", () => { seen.at = performance.now(); }, { once: true });
        requestAnimationFrame(function look() {
          if (seen.at && button.hasAttribute("data-popup-open")) seen.tip = performance.now() - seen.at;
          else requestAnimationFrame(look);
        });
      });
      const box = (await buy.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForFunction(() => Reflect.get(window, "__tip").tip > 0);
      const waited = await page.evaluate(() => Number(Reflect.get(window, "__tip").tip));
      assert.equal(waited >= 780, waits, `${symbol}: ${Math.round(waited)} ms`);
    }
  });
}
