/**
 * Home search (board V60): the field with its "/" chip and the panel under it on desktop; the app's search
 * sheet on the phone (the phone board has no search screen). The search, coins and feed reads are answered
 * in the page (`page.route`) until the stub serves them; every other read is the stub's.
 *
 * `E2E_SEARCH_PATH` points the desktop tests at another page that mounts it (default "/").
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Locator, Page } from "playwright-core";

import { feedItem, fixturePresale, FIXTURE_NOW } from "../../test/fixtures/social/feed-fixtures.ts";
import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { alive, COINS, openHome, type Frame } from "../lib/home.ts";
import { stub, STUB_URL } from "../lib/stub.ts";

const SEARCH_PATH = process.env.E2E_SEARCH_PATH ?? "/";
const PICKS_KEY = "blast.srRecent";

const PEOPLE = [
  { callsign: "stonecutter", display_name: "Stonecutter", avatar_url: null, verified: false },
  { callsign: "kai", display_name: "Kai", avatar_url: null, verified: false },
  { callsign: "juno", display_name: "Juno", avatar_url: null, verified: false },
];
const AS_OF = { checkpoint: 40_000, timestamp_ms: FIXTURE_NOW, lag_ms: 1_000 };
const actor = (callsign: string, name: string) => ({ type: "account", callsign, display_name: name, avatar_url: null, x_handle: null, verified: false, path: `/@${callsign}` });
const POSTS = [
  feedItem({ entry_id: "a:5000:1:0:0", actor: actor("stonecutter", "Stonecutter") as never, presale: fixturePresale({ icon_url: "", name: "Stone Fund", symbol: "SFND" }), why: { why_id: "00000000-0000-4000-8000-0000000e2e03", text: "The maker never sold." } }),
  feedItem({ entry_id: "a:4999:1:0:0", actor: actor("kai", "Kai") as never, presale: fixturePresale({ icon_url: "", name: "Meridian", symbol: "MRDN" }), why: { why_id: "00000000-0000-4000-8000-0000000e2e04", text: "Holding for the next leg." }, big: false }),
];

/** Answers the reads the panel makes; returns the search terms asked for, in order. */
async function answerSearchReads(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/\/api\/social\/search(\?|$)/, (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    asked.push(q);
    const people = PEOPLE.filter((person) => !q || person.callsign.includes(q) || person.display_name.toLowerCase().includes(q));
    return route.fulfill({ json: { query: q, presales: [], people, as_of: AS_OF } });
  });
  await page.route(/\/api\/social\/trades\/coins(\?|$)/, (route) => route.fulfill({ json: { coins: [], next_cursor: null } }));
  await page.route(/\/api\/social\/feed(\?|$)/, (route) => route.fulfill({ json: { items: POSTS, next_cursor: null, as_of: AS_OF } }));
  return asked;
}

const pick = (symbol: string) => {
  const coin = COINS[symbol]!;
  return { key: `c:${coin.coinType}`, href: `/coin/${encodeURIComponent(coin.coinType)}`, face: { kind: "coin", symbol, toneKey: coin.coinType }, name: coin.name, sub: symbol, label: `${coin.name}, ${symbol}` };
};

type Desk = { page: Page; field: Locator; panel: Locator; asked: string[] };

/** Desktop Home, live, with the search reads answered. */
async function openDesk(t: TestContext, storage: Record<string, string> = {}): Promise<Desk> {
  const home = await openHome(t, { frame: "desktop", path: SEARCH_PATH, storage });
  const asked = await answerSearchReads(home.page);
  // Home is live (hydrated): before that the shell alone hears "/" and opens the app's search sheet.
  await home.live();
  await alive(home.page.locator("[data-home-search-trigger]"));
  const panel = home.page.getByRole("dialog", { name: "Search" });
  return { page: home.page, field: panel.getByRole("combobox"), panel, asked };
}

/**
 * Opens Home again and waits until it is live: its live socket (opened by Home's effects, so after hydration) says
 * fresh. Before that the shell alone hears "/" and opens the app's search sheet.
 */
async function reloadLive(page: Page) {
  const stubHost = new URL(STUB_URL).host;
  const fresh = new Promise<void>((resolve) => {
    page.on("websocket", (ws) => {
      if (new URL(ws.url()).host !== stubHost) return;
      ws.on("framereceived", (frame) => { if (String(frame.payload).includes('"state":"fresh"')) resolve(); });
    });
  });
  await page.goto(SEARCH_PATH);
  await fresh;
}

const group = (panel: Locator, title: string) => panel.getByRole("group", { name: title });
const options = (scope: Locator) => scope.getByRole("option");

/** The first row of the `title` group, read once the rows stop changing: results for a shorter term can still
 * show while the last keystroke's read lands, and an index taken from them points past the final list. */
async function settledIndex(desk: Desk, title: string): Promise<number> {
  const read = () => options(desk.panel).evaluateAll((rows) => rows.map((row) => row.closest("[role=group]")?.querySelector(".sr-gh")?.textContent ?? ""));
  let last = await read();
  for (let tries = 0; tries < 40; tries++) {
    await desk.page.waitForTimeout(250);
    const now = await read();
    if (now.join("|") === last.join("|") && now.includes(title)) return now.indexOf(title);
    last = now;
  }
  assert.fail(`the ${title} rows never settled: ${last.join(", ")}`);
}

async function typeTerm(desk: Desk, text: string) {
  await desk.page.keyboard.press("/");
  await desk.field.pressSequentially(text);
  await desk.panel.waitFor();
}

test("desktop: / focuses the field and opens the panel with Recent first", async (t) => {
  const desk = await openDesk(t, { [PICKS_KEY]: JSON.stringify([pick("SNOW"), pick("AUG")]) });
  await desk.page.locator("body").click({ position: { x: 700, y: 880 } });
  await desk.page.keyboard.press("/");
  await desk.panel.waitFor();
  assert.equal(await desk.field.evaluate((el) => el === document.activeElement), true, "the field has focus");
  assert.equal(await desk.field.getAttribute("aria-expanded"), "true");
  await group(desk.panel, "Hot").waitFor();
  const groups = await desk.panel.getByRole("group").evaluateAll((all) => all.map((one) => one.firstElementChild?.textContent));
  assert.deepEqual(groups.slice(0, 2), ["Recent", "Hot"]);
  assert.deepEqual(await options(group(desk.panel, "Recent")).evaluateAll((rows) => rows.map((row) => row.querySelector(".sr-n")?.textContent)), ["Snowball", "August"]);
});

test("desktop: typing gives Coins, People and Posts for the term", async (t) => {
  const desk = await openDesk(t);
  await typeTerm(desk, "sto");
  await group(desk.panel, "People").waitFor();
  assert.deepEqual(await desk.panel.locator(".sr-gh").allInnerTexts(), ["Coins", "People", "Theses"]);
  assert.match(await options(group(desk.panel, "Coins")).first().innerText(), /Stone Cut/);
  assert.match(await options(group(desk.panel, "People")).first().innerText(), /Stonecutter/);
  assert.match(await options(group(desk.panel, "Theses")).first().innerText(), /Stonecutter/);
  assert.equal(await desk.page.getByRole("listbox", { name: "Results" }).count(), 1);
  // The debounce: one read for the settled term, none for "s" or "st".
  assert.deepEqual(desk.asked.filter((q) => q !== ""), ["sto"]);
});

test("desktop: Alt+1..4 switch the panel's topics, not Home's tabs", async (t) => {
  const desk = await openDesk(t);
  const homeTab = () => desk.page.getByRole("tablist", { name: "Home lists" }).getByRole("tab", { selected: true }).innerText();
  const before = await homeTab();
  const url = desk.page.url();
  await typeTerm(desk, "sto");
  await group(desk.panel, "People").waitFor();
  const topic = () => desk.panel.getByRole("tablist", { name: "Topics" }).getByRole("tab", { selected: true }).innerText();
  await desk.page.keyboard.press("Alt+Digit2");
  assert.match(await topic(), /Coins/);
  assert.deepEqual(await desk.panel.locator(".sr-gh").allInnerTexts(), ["Coins"]);
  await desk.page.keyboard.press("Alt+Digit3");
  assert.match(await topic(), /People/);
  await desk.page.keyboard.press("Alt+Digit4");
  assert.match(await topic(), /Theses/);
  await desk.page.keyboard.press("Alt+Digit1");
  assert.match(await topic(), /All/);
  assert.equal(desk.page.url(), url, "the page did not move");
  assert.equal(await desk.field.evaluate((el) => el === document.activeElement), true, "focus stays in the field");
  // The open window hides the page behind it from roles.
  await desk.page.keyboard.press("Escape");
  await desk.panel.waitFor({ state: "detached" });
  assert.equal(await homeTab(), before, "Home's tab did not change");
});

for (const [kind, term, title, target] of [
  ["a coin", "sto", "Coins", /\/coin\//],
  ["a person", "stonecut", "People", /\/@stonecutter$/],
  ["a thesis", "kai", "Theses", /\/p\//],
] as const) {
  test(`desktop: arrow keys and Enter open ${kind}`, async (t) => {
    const desk = await openDesk(t);
      await typeTerm(desk, term);
    // Every group has landed (a late group would move the lit row under the keys).
    await group(desk.panel, "People").waitFor();
    await group(desk.panel, title).waitFor();
    const all = options(desk.panel);
    const index = await settledIndex(desk, title);
    for (let n = 0; n < index; n++) await desk.page.keyboard.press("ArrowDown");
    const lit = all.nth(index);
    assert.equal(await lit.getAttribute("aria-selected"), "true");
    assert.equal(await desk.field.getAttribute("aria-activedescendant"), await lit.getAttribute("id"));
    await desk.page.keyboard.press("Enter");
    await desk.page.waitForURL(target, { timeout: 90_000, waitUntil: "commit" });
  });
}

test("desktop: no match offers a fresh search", async (t) => {
  const { page } = await openHome(t, { frame: "desktop" });
  await answerSearchReads(page);
  await alive(page.locator("[data-home-search-trigger]"));
  await page.locator("[data-home-search-trigger]").click();
  const panel = page.getByRole("dialog", { name: "Search" });
  const field = panel.getByRole("combobox");
  await field.fill("zzzz");
  await panel.getByText("No results found").waitFor();
  assert.equal(await options(panel).count(), 0);
  await panel.getByRole("button", { name: "Clear search" }).click();
  assert.equal(await field.inputValue(), "");
  assert.ok(await field.evaluate(input => input === document.activeElement));
});

test("desktop: Escape closes the panel", async (t) => {
  const desk = await openDesk(t);
  await typeTerm(desk, "sto");
  await desk.page.keyboard.press("Escape");
  await desk.panel.waitFor({ state: "detached" });
});

test("desktop: Enter before the answer opens the top match when it lands; closing first drops it", async (t) => {
  const { page, live } = await openHome(t, { frame: "desktop", path: SEARCH_PATH });
  await answerSearchReads(page);
  await live();
  let release: () => void = () => undefined;
  const hold = () => new Promise<void>((resolve) => { release = resolve; });
  let gate = hold();
  await page.route(/\/api\/social\/search(\?|$)/, async (route) => {
    await gate;
    await route.fallback();
  });
  const trigger = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Search" });
  const panel = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
  const field = panel.getByRole("combobox");

  // Closed before the answer: the held Enter is dropped, and searching again opens nothing.
  await alive(page.locator("[data-home-search-trigger]"));
  await trigger.click();
  await field.fill("sto");
  await field.press("Enter");
  await field.press("Escape");
  await panel.waitFor({ state: "detached" });
  release();
  await trigger.click();
  await field.fill("sto");
  // People come only from the answer: once they show, a held Enter would have fired.
  await group(panel, "People").waitFor();
  await page.waitForTimeout(500);
  assert.doesNotMatch(page.url(), /\/coin\//, "no row opened on its own");

  // Held open: Enter waits for the answer, then opens the top match.
  gate = hold();
  await field.fill("stone");
  await field.press("Enter");
  await page.waitForTimeout(1_000);
  assert.doesNotMatch(page.url(), /\/coin\//, "nothing opens before the answer");
  release();
  await page.waitForURL(/\/coin\//, { timeout: 90_000, waitUntil: "commit" });
});

for (const frame of ["desktop", "phone"] as const) {
  for (const own of frame === "desktop" ? [false, true] : [false]) test(`${frame}: ${own ? "Home's own Search" : "Search"} pressed before the page's code has arrived opens one window, and closes for good`, async (t) => {
    const { page } = await openHome(t, { frame, path: SEARCH_PATH });
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    await page.route(/\/_next\/static\/.*\.js/, async (route) => { await arrived; await route.continue(); });
    await page.reload({ waitUntil: "commit" });
    await (own ? page.locator("[data-home-search-trigger]")
      : page.getByRole("navigation", { name: frame === "desktop" ? "Primary" : "Main" }).getByRole("button", { name: "Search" })).click();
    arrive();
    const panel = page.locator("[role=dialog]").filter({ has: page.locator("[role=combobox]") });
    await panel.first().waitFor({ timeout: 40_000 });
    await page.waitForTimeout(1_000);
    assert.equal(await panel.count(), 1);
    if (frame === "desktop") {
      const listId = await page.locator("[data-home-search-trigger]").getAttribute("data-home-search-trigger");
      assert.equal(await panel.locator("[role=combobox]").getAttribute("aria-controls"), listId, "the window Home itself has");
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await page.waitForTimeout(1_000);
    assert.equal(await panel.count(), 0);
  });
}

/** A named shot for the review, when E2E_ARTIFACTS names a folder. */
async function screenshot(page: Page, name: string) {
  const folder = process.env.E2E_ARTIFACTS;
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`) });
}

for (const [frame, theme] of [["desktop", "light"], ["desktop", "dark"], ["phone", "light"], ["phone", "dark"]] as const) {
  test(`${frame} ${theme}: a known coin leads a copy of its ticker, and its page opens Buy`, async (t) => {
    const known = listedType("HARBOR");
    const home = await openHome(t, { frame, theme, path: SEARCH_PATH });
    const { page } = home;
    await answerSearchReads(page);
    // The coins read fails, so only Home's copy and the catalog can answer.
    await page.route(/\/api\/social\/trades\/coins(\?|$)/, (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Try again." } } }));
    await home.live();
    const copy = await stub.addCoin({ lane: "new", symbol: "HARBOR", name: "Harbor copy" });
    // The Top 10 read Home's list as the page opened, before the copy was there.
    await page.reload();
    const search = page.getByRole("navigation", { name: frame === "desktop" ? "Primary" : "Main" }).getByRole("button", { name: "Search" });
    await alive(search);
    await search.click();
    const panel = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
    const field = panel.getByRole("combobox");
    const coins = panel.getByRole("option").filter({ hasText: "HARBOR" });
    // Enter is early only while the search is unanswered, so its answer waits for the press.
    const pressed = Promise.withResolvers<void>();
    await page.route(/\/api\/social\/search(\?|$)/, async (route) => {
      await pressed.promise;
      await route.fallback();
    });
    await field.fill("harbor");
    await field.press("Enter");
    pressed.resolve();
    await coins.nth(1).waitFor();
    assert.deepEqual(
      await coins.evaluateAll((rows) => rows.map((row) => decodeURIComponent((row.closest("a") ?? row.querySelector("a"))?.getAttribute("href") ?? ""))),
      [`/coin/${known}`, `/coin/${copy.coinType}`],
    );
    await page.waitForTimeout(1_000);
    assert.doesNotMatch(page.url(), /\/coin\//, "an early Enter opens nothing when the coins read fails");
    await screenshot(page, `known-coin-search-${frame}-${theme}`);

    await field.press("Enter");
    await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/coin/${known}`, { timeout: 90_000, waitUntil: "commit" });
    const buy = page.getByRole("button", { name: "Buy HARBOR" });
    await buy.waitFor({ timeout: 90_000 });
    await screenshot(page, `known-coin-page-${frame}-${theme}`);
    await buy.click();
    await page.getByRole("dialog").getByText("HARBOR").first().waitFor();
    await screenshot(page, `known-coin-buy-${frame}-${theme}`);
  });
}

test("desktop: Enter on a recent coin opens it, though Trending lands later and would take its place", async (t) => {
  // Away from Home the panel reads Trending when it opens, so Recent is on screen first.
  const home = await openHome(t, { frame: "desktop", path: "/settings", storage: { [PICKS_KEY]: JSON.stringify([pick("AUG")]) } });
  const { page } = home;
  await answerSearchReads(page);
  const gate = Promise.withResolvers<void>();
  for (const read of [/\/api\/social\/search(\?|$)/, /\/api\/social\/home(\?|$)/]) {
    await page.route(read, async (route) => {
      await gate.promise;
      await route.fallback();
    });
  }
  try {
    const search = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Search" });
    const panel = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
    // Settings has no live socket to wait for, and a click before the page is hydrated is lost.
    await search.click();
    await panel.waitFor({ timeout: 3_000 }).catch(() => search.click());
    const lit = panel.locator('[role="option"][aria-selected="true"]').first();
    await lit.waitFor();
    assert.match(await lit.innerText(), /AUG/);
    // Neither read has answered, so only a press that opens the row on screen can move the page.
    await panel.getByRole("combobox").press("Enter");
    await page.waitForURL(/\/coin\//, { timeout: 90_000, waitUntil: "commit" });
    assert.ok(decodeURIComponent(page.url()).endsWith(COINS.AUG!.coinType), page.url());
  } finally {
    gate.resolve();
  }
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a pending search replaces stale options before showing an empty result`, async (t) => {
    const home = await openHome(t, { frame, path: SEARCH_PATH });
    const { page } = home;
    await answerSearchReads(page);
    await home.live();
    const nav = page.getByRole("navigation", { name: frame === "desktop" ? "Primary" : "Main" });
    await nav.getByRole("button", { name: "Search" }).click();
    const panel = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
    const field = panel.getByRole("combobox");
    await field.fill("stonecutter");
    await panel.getByRole("option").filter({ hasText: "Stonecutter" }).first().waitFor();

    const gate = Promise.withResolvers<void>();
    await page.route(/\/api\/social\/search\?.*zzzz/, async (route) => {
      await gate.promise;
      await route.fallback();
    });
    try {
      const requested = page.waitForRequest(/\/api\/social\/search\?.*zzzz/);
      await field.fill("zzzz");
      await requested;
      await panel.locator('[role="listbox"][aria-busy="true"]').waitFor();
      assert.equal(await panel.getByRole("option").count(), 0);
      assert.equal(await panel.getByText("No results found").count(), 0);
    } finally {
      gate.resolve();
    }
    await panel.getByText("No results found").waitFor();
  });
}

test("desktop: the rail's Search focuses the field and opens the panel", async (t) => {
  const home = await openHome(t, { frame: "desktop", path: SEARCH_PATH });
  await answerSearchReads(home.page);
  await home.live();
  await home.page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Search" }).click();
  const field = home.page.getByRole("dialog", { name: "Search", exact: true }).getByRole("combobox");
  // The dialog applies initial focus after mounting the field.
  await field.and(home.page.locator(":focus")).waitFor({ timeout: 2_000 });
});

test("desktop: an opened coin is under Recent after a reload", async (t) => {
  const desk = await openDesk(t);
  await typeTerm(desk, "stone cut");
  await group(desk.panel, "Coins").waitFor();
  await desk.page.keyboard.press("Enter");
  await desk.page.waitForURL(/\/coin\//, { timeout: 90_000, waitUntil: "commit" });
  const stored = await desk.page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string }[], PICKS_KEY);
  assert.equal(stored[0]?.name, "Stone Cut");
  await reloadLive(desk.page);
  await alive(desk.page.locator("[data-home-search-trigger]"));
  await desk.page.keyboard.press("/");
  await group(desk.panel, "Recent").waitFor();
  assert.match(await options(group(desk.panel, "Recent")).first().innerText(), /Stone Cut/);
});

/* The phone keeps the app's search sheet (Mobile.dc.html draws no search screen). */
async function openPhoneSearch(t: TestContext, frame: Frame = "phone") {
  const home = await openHome(t, { frame });
  await answerSearchReads(home.page);
  await home.page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Search" }).tap();
  const sheet = home.page.getByRole("dialog").filter({ has: home.page.getByRole("combobox", { name: "Search" }) });
  await sheet.waitFor();
  return { home, sheet, field: sheet.getByRole("combobox", { name: "Search" }) };
}

test("phone: the tab bar's Search opens the search sheet with the field focused", async (t) => {
  const { field } = await openPhoneSearch(t);
  assert.equal(await field.evaluate((el) => el === document.activeElement), true);
});

test("phone: typing finds people, and a person opens", async (t) => {
  const { home, sheet, field } = await openPhoneSearch(t);
  await field.fill("stonecut");
  const row = sheet.getByRole("option").filter({ hasText: "Stonecutter" }).first();
  await row.waitFor();
  await row.tap();
  await home.page.waitForURL(/\/@stonecutter$/, { timeout: 90_000, waitUntil: "commit" });
});

test("phone: Escape closes the sheet", async (t) => {
  const { home, sheet } = await openPhoneSearch(t);
  await home.page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Search opens on Recent, and Buy beside a coin opens Swap on it`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, storage: { [PICKS_KEY]: JSON.stringify([pick("SNOW")]) } });
    const { page } = home;
    await home.live();
    await page.getByRole("navigation", { name: frame === "desktop" ? "Primary" : "Main" }).getByRole("button", { name: "Search" }).click();
    const panel = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
    await panel.getByRole("group", { name: "Hot" }).waitFor();
    assert.deepEqual((await panel.getByRole("group").evaluateAll((groups) => groups.map((group) => group.firstElementChild?.textContent))).slice(0, 2), ["Recent", "Hot"]);
    await panel.getByRole("button", { name: "Buy SNOW" }).waitFor();
    await panel.getByRole("combobox").fill("stone");
    const buy = panel.getByRole("button", { name: "Buy STONE" });
    await buy.click();
    const swap = page.getByRole("dialog").filter({ hasText: "You get" });
    await swap.getByRole("button", { name: /STONE/ }).first().waitFor();
    await panel.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, "/", "the coin's page does not open");
  });
}
