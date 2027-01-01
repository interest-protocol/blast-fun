/**
 * Home's Theses tab (`PostsFeed`) on the phone (390x844) and the desktop (1440x900): the stub's theses and its live
 * trades in one feed, the line a thesis is written from, and on the desktop who to follow beside it.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Locator } from "playwright-core";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";

import { aggregatorDown, alive, eventually, openHome, tickUntil, waitForDesktopToolbar, type Frame, type HomeOptions } from "../lib/home.ts";
import { stub, STUB_URL } from "../lib/stub.ts";

const FRAMES: readonly Frame[] = ["phone", "desktop"];

/** One finger on the glass, as the page hears it: it lands on a line, or lifts from it. */
const touch = (line: Locator, type: "touchstart" | "touchend") => line.evaluate((node, type) => {
  const finger = new Touch({ identifier: 1, target: node });
  node.dispatchEvent(new PointerEvent(type === "touchstart" ? "pointerdown" : "pointerup", { bubbles: true, pointerType: "touch" }));
  node.dispatchEvent(new TouchEvent(type, { bubbles: true, changedTouches: [finger], touches: type === "touchstart" ? [finger] : [] }));
}, type);

/** Home on the Theses tab, its feed read and its socket fresh. */
async function openTheses(t: TestContext, frame: Frame, options: HomeOptions = {}) {
  const home = await openHome(t, { frame, autoTicker: false, reducedMotion: true, ...options });
  await home.row("MOON").waitFor();
  await home.live({ scope: "home_lanes" });
  if (frame === "desktop") await waitForDesktopToolbar(home.page);
  await home.page.getByRole("tab", { name: "Theses", exact: true }).click({ timeout: 40_000 });
  const panel = home.page.getByRole("tabpanel", { name: "Theses" });
  const theses = panel.getByRole("article");
  const runs = panel.locator("[data-trades]");
  const trades = runs.getByRole("listitem");
  await theses.first().waitFor();
  await trades.first().waitFor();
  return {
    ...home, panel, theses, runs, trades, pill: panel.getByRole("button", { name: /new trades?$/ }),
    /** The feed read down: a thesis by its author's first name, a run by its number of lines. */
    order: () => panel.locator("article, [data-trades]").evaluateAll((all) => all.map((one) => one.matches("article")
      ? one.querySelector("h3")!.textContent.split(/[ ,]/)[0]! : one.querySelectorAll("li").length)),
    sort: (name: string) => home.page.getByRole("radiogroup", { name: "Theses" }).getByRole("radio", { name }).click(),
  };
}

const words = async (part: Locator) => (await part.innerText()).replace(/\s+/g, " ");

for (const frame of FRAMES) {
  test(`${frame}: theses and trades are one feed: Top by rank with the newest trades between, New by time`, async (t) => {
    const { panel, theses, trades, order, sort } = await openTheses(t, frame, { signedIn: true });
    await eventually(async () => (await order()).join(" ") === "3 Mika 3 Aleksandra 2 Dizzy Reserved Rho", async () => (await order()).join(" "));
    // Their position and profit come after the list, each into its own column.
    await theses.first().getByText("Position", { exact: true }).waitFor();
    assert.match(await words(theses.first()), /Mika.*still holds.*3\.4×.*\$MOON.*Position \$\d.*Profit \+\$812\.50.*Posted at \$2\.\d+K.*Now \$9\.\d+K/i);
    assert.doesNotMatch(await words(theses.filter({ hasText: "Reserved" })), /Position|Profit/, "a private one shows neither");
    assert.match(await words(trades.first()), /^r?\s*rho bought \$42.*MOON.*2m ago at \$9\.4K/);
    assert.equal(await panel.getByRole("heading", { name: "Latest trades" }).count(), 0);

    await sort("New");
    // Five trades are newer than Rho's thesis: three lines, and one that opens the rest.
    await eventually(async () => (await order()).join(" ") === "3 Rho 1 Reserved 1 Dizzy 1 Aleksandra Mika", async () => (await order()).join(" "));
    await sort("Following");
    await eventually(async () => (await theses.count()) === 1, "the followed ones");
    assert.deepEqual((await words(panel)).match(/0x66/g), null, "and the trades of people you follow");
  });

  test(`${frame}: past three trades in a row the rest fold into one line that opens in place`, async (t) => {
    const { panel, runs, sort } = await openTheses(t, frame);
    await sort("New");
    const more = panel.getByRole("button", { name: "2 more trades" });
    await more.waitFor();
    const run = runs.first();
    const top = (await run.boundingBox())!.y, pressed = (await more.boundingBox())!.y;
    await more.click();
    await eventually(async () => (await run.getByRole("listitem").count()) === 5, "every trade");
    assert.equal((await run.boundingBox())!.y, top);
    const fewer = panel.getByRole("button", { name: "Show fewer trades" });
    assert.equal((await fewer.boundingBox())!.y, pressed, "the line stays under the finger");
    assert.equal(await fewer.getAttribute("aria-expanded"), "true");
    await fewer.click();
    await eventually(async () => (await run.getByRole("listitem").count()) === 3, "three again");
  });

  test(`${frame}: one press shows theses only, and it is remembered`, async (t) => {
    const { page, runs, theses } = await openTheses(t, frame);
    const only = page.getByRole("button", { name: "Theses only", exact: true });
    await only.click();
    await runs.first().waitFor({ state: "detached" });
    assert.equal(await theses.count(), 5);
    await page.reload();
    await theses.first().waitFor();
    assert.equal(await only.getAttribute("aria-pressed"), "true");
    assert.equal(await runs.count(), 0);
    await alive(only);
    await only.click();
    await runs.first().waitFor();
  });

  test(`${frame}: a trade that lands under the reader waits behind the button, which puts it on top`, async (t) => {
    const { page, trades, pill } = await openTheses(t, frame);
    // Nobody on the feed: it lands by itself, and never while the pointer is on it or once a finger was.
    await stub.emitTrade({ symbol: "PICO", side: "sell", sui: 10, usd: 32 });
    await trades.first().getByRole("link", { name: /sold \$32 of PICO/ }).waitFor();
    assert.equal(await pill.count(), 0);
    if (frame === "desktop") await trades.first().hover();
    else await touch(trades.first(), "touchstart");
    const before = await words(trades.first());
    await stub.emitTrade({ symbol: "HALO", side: "buy", sui: 37.5, usd: 120 });
    await pill.waitFor();
    assert.match(await words(pill), /1 new trade/);
    assert.equal(await words(trades.first()), before, "the line under the reader stays");
    await pill.click();
    await trades.first().getByRole("link", { name: /bought \$120 of HALO/ }).waitFor();
    assert.equal(await trades.first().locator(".k-new").count(), 1, "it fades in");
    await pill.waitFor({ state: "detached" });

    // Down the page it waits too, and the button leads back up.
    await page.mouse.wheel(0, 700);
    await eventually(() => page.evaluate(() => window.scrollY > 300), "down the page");
    await stub.emitTrade({ symbol: "TIDE", side: "buy", sui: 5, usd: 16 });
    await pill.waitFor();
    await pill.click();
    await eventually(() => page.evaluate(() => window.scrollY === 0), "back on top");
    await trades.first().getByRole("link", { name: /bought \$16 of TIDE/ }).waitFor();
    if (frame === "desktop") return;
    // Back on top by hand, they come in by themselves again.
    await page.mouse.wheel(0, 700);
    await eventually(() => page.evaluate(() => window.scrollY > 300), "down the page");
    await page.evaluate(() => window.scrollTo(0, 0));
    await eventually(() => page.evaluate(() => window.scrollY === 0), "back on top");
    await stub.emitTrade({ symbol: "MINT", side: "buy", sui: 5, usd: 17 });
    await trades.first().getByRole("link", { name: /bought \$17 of MINT/ }).waitFor();
    // Not before the finger that brought them there has lifted.
    await touch(trades.first(), "touchstart");
    await page.mouse.wheel(0, 700);
    await eventually(() => page.evaluate(() => window.scrollY > 300), "down the page");
    await page.evaluate(() => window.scrollTo(0, 0));
    await eventually(() => page.evaluate(() => window.scrollY === 0), "back on top");
    await stub.emitTrade({ symbol: "PICO", side: "buy", sui: 5, usd: 18 });
    await pill.waitFor();
    await touch(trades.first(), "touchend");
    await trades.first().getByRole("link", { name: /bought \$18 of PICO/ }).waitFor();
  });

  test(`${frame}: a thesis's result follows its coin, and its rocket counts the press`, async (t) => {
    const { theses, live } = await openTheses(t, frame, { signedIn: true });
    const best = theses.first();
    await live();
    await tickUntil({ symbol: "MOON", capPct: 100 }, async () => /6\.8×/.test(await best.innerText()), "the live result");
    const rocket = best.getByRole("button", { name: /^Rocket, / });
    await rocket.click();
    await eventually(async () => (await rocket.getAttribute("aria-label")) === "Rocket, 42", "the like");
  });

  test(`${frame}: a trade's quick buy asks the wallet at once, with no dialog`, async (t) => {
    const { trades, wallet, expectNoDialog } = await openTheses(t, frame, { signedIn: true });
    const line = trades.filter({ hasText: "AUG" }).first();
    await line.scrollIntoViewIfNeeded();
    const buy = line.getByRole("button", { name: /^Quick buy/ });
    await buy.click();
    assert.equal((await wallet.next(15_000)).kind, "signTransaction");
    assert.equal(wallet.requests().length, 1, "one signing request");
    await expectNoDialog();
    await wallet.reject();
  });

  test(`${frame}: all of the writing line opens the viewer's coins`, async (t) => {
    const mine = await openTheses(t, frame, { signedIn: true });
    const post = mine.panel.getByRole("button", { name: "Post thesis", exact: true });
    // All of the line presses it.
    const line = (await post.locator("..").boundingBox())!;
    await alive(post);
    await mine.page.mouse.click(line.x + 80, line.y + line.height / 2);
    const dialog = mine.page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^AUG, .*Write a thesis$/ }).waitFor();
  });

  test(`${frame}: a visitor's writing line asks to sign in`, async (t) => {
    const { page, panel } = await openTheses(t, frame);
    const post = panel.getByRole("button", { name: "Post thesis", exact: true });
    await alive(post);
    await post.click();
    await page.waitForURL(/\/sign-in/);
  });
}

test("phone: coins that arrive after the feed move nothing under a finger", async (t) => {
  let release = () => {};
  const coins = new Promise<void>((resolve) => { release = resolve; });
  const { page, panel, trades: lines } = await openTheses(t, "phone");
  await page.route("**/api/app/home?*", async (route) => {
    const { search } = new URL(route.request().url());
    const board = await (await fetch(`${STUB_URL}/api/app/home${search}`)).json() as AppHome;
    await coins;
    // One of them was traded a moment ago, which only this answer says.
    await route.fulfill({ json: { ...board, columns: { ...board.columns, new: board.columns.new.map((row, index) => index ? row : { ...row, last_trade: { side: "buy", usd: "120.00", at_ms: Date.now() } }) } } });
  });
  await page.reload();
  await lines.first().waitFor();
  const feed = () => panel.locator("article, [data-trades]").evaluateAll((all) => all.map((one) => one.matches("article") ? "thesis"
    : [...one.querySelectorAll("li")].map((line) => line.textContent.replace(/Buy \d+$/, "")).join(" ")));
  await touch(lines.first(), "touchstart");
  const before = await feed();
  const answered = page.waitForResponse(/\/api\/app\/home\?/);
  release();
  await answered;
  // A buy on a trade's line needs its coin, so the coins are in.
  await lines.first().getByRole("button", { name: /^Quick buy/ }).waitFor();
  assert.deepEqual(await feed(), before);
});

test("desktop: the week's best traders stand beside the feed, each with a Follow button", async (t) => {
  const { page, panel } = await openTheses(t, "desktop", { signedIn: true });
  const traders = page.getByRole("region", { name: "Traders to follow" });
  await traders.waitFor();
  assert.equal(await page.getByRole("region", { name: "Live trades" }).count(), 0, "the feed has the trades");
  assert.match(await words(traders), /Mika \+\$1\.2K.*Rho \+\$812/);
  const [side, feed] = await Promise.all([traders.boundingBox(), panel.locator(".hp-list").first().boundingBox()]);
  assert.ok(Math.abs(side!.y - feed!.y) <= 1, "the side starts where the feed does");

  const follow = traders.getByRole("listitem").filter({ hasText: "Dizzy" }).getByRole("button");
  const asked = page.waitForRequest((request) => request.method() !== "GET" && /follow/.test(request.url()));
  await follow.click();
  await asked;
  assert.match(await traders.getByRole("link", { name: "See the full ranking" }).getAttribute("href") ?? "", /^\/leaderboard/);
});

test("desktop: a server without the week's traders leaves no empty card", async (t) => {
  const home = await openHome(t, { frame: "desktop", autoTicker: false });
  await home.page.route(/\/api\/social\/home\/traders\/week/, (route) => route.fulfill({ status: 403, json: { error: { code: "read_forbidden", message: "no" } } }));
  await home.row("MOON").waitFor();
  await waitForDesktopToolbar(home.page);
  await home.page.getByRole("tab", { name: "Theses", exact: true }).click();
  const feed = home.page.getByRole("tabpanel", { name: "Theses" });
  await feed.getByRole("article").first().waitFor();
  const traders = home.page.getByRole("region", { name: "Traders to follow" });
  await traders.waitFor({ state: "detached" });
  await eventually(async () => (await feed.boundingBox())!.width > 1200, "a visitor's feed takes the whole width");
});

test("desktop: Shift-click on a trade's buy opens the amount picker without signing", async (t) => {
  const { page, trades, wallet } = await openTheses(t, "desktop", { signedIn: true });
  await aggregatorDown(page);
  const buy = trades.filter({ hasText: "AUG" }).first().getByRole("button", { name: /^Quick buy/ });
  await buy.click({ modifiers: ["Shift"] });
  await page.getByRole("dialog", { name: /Buy AUG/ }).waitFor();
  assert.equal(wallet.requests().length, 0);
});

test("desktop: in the grid every card is as tall as the next, the trades' too, and a trade's line stays inside its card", async (t) => {
  const { page, panel, sort } = await openTheses(t, "desktop", { signedIn: true });
  await sort("New");
  await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Grid" }).click();
  for (const width of [1440, 1120]) {
    await page.setViewportSize({ width, height: 900 });
    await panel.getByRole("button", { name: /^Sell/ }).first().waitFor();
    const cards = await panel.locator("article, [data-trades]").evaluateAll((all) => all.map((card) => {
      const { height, right } = card.getBoundingClientRect();
      return { height: Math.round(height), lines: card.querySelectorAll("li").length, inside: [...card.querySelectorAll("li :is(a, button)")].every((part) => part.getBoundingClientRect().right <= right + 1) };
    }));
    assert.equal(new Set(cards.map(({ height }) => height)).size, 1, JSON.stringify(cards));
    assert.ok(cards.every(({ inside }) => inside), JSON.stringify(cards));
    assert.ok(cards.slice(0, -1).every(({ lines }) => lines === 0 || lines === 3), `a card of trades is full: ${JSON.stringify(cards)}`);
  }
});

test("phone: at 320px a trade keeps two lines and its buy stays on the page", async (t) => {
  const { page, trades } = await openTheses(t, "phone");
  await page.setViewportSize({ width: 320, height: 640 });
  const lines = await trades.evaluateAll((all) => all.map((line) => ({ height: line.getBoundingClientRect().height, right: line.querySelector("button")!.getBoundingClientRect().right })));
  assert.ok(lines.every(({ height, right }) => height <= 72 && right <= 320), JSON.stringify(lines));
});
