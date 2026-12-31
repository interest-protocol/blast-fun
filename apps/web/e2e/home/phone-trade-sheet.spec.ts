import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Locator } from "playwright-core";

import { COINS, eventually, openHome } from "../lib/home.ts";

/** The coin's page on a phone, its trade sheet opened by Buy. No wallet signs anything here. */
async function openSheet(t: TestContext, coin: "AUG" | "MOON", { width = 390, height = 659, reducedMotion = true, openBuy = false } = {}) {
  const home = await openHome(t, { frame: "phone", path: `/coin/${encodeURIComponent(COINS[coin]!.coinType)}`, signedIn: true, reducedMotion });
  const { page } = home;
  await page.setViewportSize({ width, height });
  // A buy signed ten minutes ago whose end nobody has said yet (open-trade.ts), whatever wallet asks.
  if (openBuy) {
    await page.addInitScript((atMs) => {
      const read = Storage.prototype.getItem;
      const open = JSON.stringify([{ digest: "9".repeat(44), side: "buy", atMs, untilMs: atMs + 3_600_000 }]);
      Storage.prototype.getItem = function (key) { return key.startsWith("blast:open-trade:v1:") ? open : read.call(this, key); };
    }, Date.now() - 600_000);
    await page.reload();
  }
  const plot = page.locator("[data-kline-plot][data-timing-state=settled]").first();
  await plot.waitFor({ timeout: 60_000 });
  const buy = page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Buy", exact: true });
  const before = await place(plot);
  await buy.tap();
  const sheet = page.getByRole("dialog", { name: /Trade/ });
  await sheet.locator("[data-keypad-keys]").waitFor({ timeout: 30_000 });
  const type = async (keys: string) => { for (const key of keys) await sheet.getByRole("button", { name: key === "." ? "Decimal point" : key, exact: true }).tap(); };
  return { ...home, plot, sheet, before, type, close: () => page.keyboard.press("Escape").then(() => sheet.waitFor({ state: "hidden" })) };
}
/** The chart's size, the room it takes and how far the page is scrolled. */
const place = (plot: Locator) => plot.evaluate((element: HTMLElement) => ({ height: element.offsetHeight, room: element.offsetHeight + parseFloat(getComputedStyle(element).marginBottom), scroll: scrollY }));
const top = async (target: Locator) => Math.round((await target.boundingBox())!.y);

test("the live chart stands whole between the coin's header and the trade sheet, and closing puts the page back", async (t) => {
  const { page, plot, sheet, before, close } = await openSheet(t, "AUG");
  const [bar, chart, box] = [(await page.locator('[data-coin-bar="shown"]').boundingBox())!, (await plot.boundingBox())!, (await sheet.boundingBox())!];
  assert.equal(Math.round(chart.y), Math.round(bar.y + bar.height), "it starts under the header");
  assert.ok(Math.abs(chart.y + chart.height - box.y) <= 1, `it ends at the sheet: ${chart.y + chart.height} and ${box.y}`);
  assert.ok(chart.height >= 72);
  assert.equal(await sheet.evaluate((element) => getComputedStyle(element.parentElement!.querySelector(".k-scrim")!).backgroundImage + getComputedStyle(element.parentElement!.querySelector(".k-scrim")!).backgroundColor), "nonergba(0, 0, 0, 0)", "and keeps its light");
  await close();
  // The chart may be drawn anew as the sheet leaves, so the page is read until it stands still.
  await eventually(async () => isDeepStrictEqual(await place(plot), before), "the page as it was");
});

for (const way of ["Close", "a pull down", "a press above"] as const) test(`${way} closes the sheet`, async (t) => {
  const { page, sheet } = await openSheet(t, "AUG");
  const { x, y, width, height } = (await sheet.boundingBox())!;
  if (way === "Close") await sheet.getByRole("button", { name: "Close", exact: true }).tap();
  else if (way === "a press above") await page.touchscreen.tap(x + width / 2, y - 20);
  else {
    const touch = await page.context().newCDPSession(page);
    const at = (type: string, down: number) => touch.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x: x + width / 2, y: y + 12 + down }] });
    await at("touchStart", 0);
    // Past half its height it closes however slowly it was pulled; short of that, only a flick does.
    for (let down = 20; down <= height * .7; down += 20) await at("touchMove", down);
    await at("touchEnd", 0);
  }
  await sheet.waitFor({ state: "hidden" });
});

test("the amount is typed on the sheet's own keys, and the button says what it spends", async (t) => {
  const { sheet, type } = await openSheet(t, "AUG");
  const field = sheet.locator("input[data-keypad]").first();
  assert.equal(await field.getAttribute("inputmode"), "none", "the phone's keyboard stays down");
  await type("5");
  await sheet.getByRole("button", { name: "Buy $5 of AUG" }).waitFor();
  await sheet.getByText("You get about 33,333,333 AUG").waitFor();
  await type(".5");
  assert.equal(await field.inputValue(), "5.5");
  await sheet.getByRole("button", { name: "Delete" }).tap();
  await sheet.getByRole("button", { name: "50%" }).tap();
  assert.equal(await field.inputValue(), "12.5");
});

test("a figure put in the middle of the amount stays there, and a paste is never read as more than it says", async (t) => {
  const { page, sheet, type } = await openSheet(t, "AUG");
  const field = sheet.locator("input[data-keypad]").first();
  const pick = (from: number, to: number) => field.evaluate((input: HTMLInputElement, [start, end]) => { input.focus(); input.setSelectionRange(start!, end!); }, [from, to]);
  await type("123");
  await pick(1, 1);
  await type("45");
  assert.equal(await field.inputValue(), "14,523");
  await page.keyboard.type("6");
  assert.equal(await field.inputValue(), "145,623", "a real keyboard goes on from there");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const paste = async (text: string) => { await page.evaluate((copied) => navigator.clipboard.writeText(copied), text); await page.keyboard.press("Control+V"); };
  await pick(0, 7);
  await paste("9.00");
  await sheet.getByRole("button", { name: "Buy $9 of AUG" }).waitFor();
  await pick(0, 1);
  await paste("1,5");
  // It would leave 1.5.00: the field is empty, so the 9.00 can't be sent, and the page says why, clear of the button and the keys.
  const said = page.locator("[data-sonner-toast]");
  await said.getByText("That isn’t a plain number").waitFor();
  assert.equal(await field.inputValue(), "");
  await paste("9.00");
  await pick(0, 4);
  await paste("1,234");
  await said.getByText("1,234 can be read two ways").waitFor();
  await said.getByText("The field is now empty. Use 1234 or 1.234.").waitFor();
  assert.equal(await field.inputValue(), "");
  await sheet.getByRole("button", { name: "5", exact: true }).tap();
  await sheet.getByRole("button", { name: "Buy $5 of AUG" }).click({ trial: true });
  await pick(0, 99);
  await paste("1,5");
  await sheet.getByRole("button", { name: "Buy $1.50 of AUG" }).waitFor();
});

test("two thumbs over each other type in the order they landed, and a percent keeps its decimal mark", async (t) => {
  const { page, sheet, type } = await openSheet(t, "MOON");
  const field = sheet.locator("input[data-keypad]").first();
  const middle = async (key: string, id: number) => { const box = (await sheet.getByRole("button", { name: key, exact: true }).boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2, id }; };
  const [one, two] = [await middle("1", 0), await middle("2", 1)];
  const touch = await page.context().newCDPSession(page);
  const send = (kind: "touchStart" | "touchEnd", touchPoints: (typeof one)[]) => touch.send("Input.dispatchTouchEvent", { type: kind, touchPoints });
  await send("touchStart", [one]);
  await send("touchStart", [one, two]);
  // The second thumb lifts first.
  await send("touchEnd", [one]);
  await send("touchEnd", []);
  assert.equal(await field.inputValue(), "12");
  await sheet.getByRole("button", { name: "Edit percents" }).tap();
  const percent = sheet.getByRole("textbox", { name: "First percent" });
  await percent.waitFor();
  await type("1.5");
  assert.equal(await percent.inputValue(), "1.5");
  await sheet.getByText("Use a whole number, 1 to 100").waitFor();
  const [amount, held] = [Number(await field.inputValue()), 140.1];
  assert.ok(amount < held * .02, `1.5 never fills 15%: ${amount}`);
});

test("a finger that holds Buy freezes the amount: another on the keys types nothing", async (t) => {
  const { page, sheet, type } = await openSheet(t, "AUG");
  await type("5");
  const buy = sheet.getByRole("button", { name: "Buy $5 of AUG" });
  await buy.waitFor();
  const middle = async (target: Locator, id: number) => { const box = (await target.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2, id }; };
  const [hold, key] = [await middle(buy, 0), await middle(sheet.getByRole("button", { name: "0", exact: true }), 1)];
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchEnd" | "touchCancel", touchPoints: (typeof hold)[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", [hold]);
  await send("touchStart", [hold, key]);
  await send("touchEnd", [hold]);
  assert.equal(await sheet.locator("input[data-keypad]").first().inputValue(), "5");
  // Never let go on the button: nothing is bought here.
  await send("touchCancel", []);
  await type("0");
  assert.equal(await sheet.locator("input[data-keypad]").first().inputValue(), "50", "the keys are back once it is let go");
});

test("the amount says its coin to a screen reader, and Max says it is the whole balance", async (t) => {
  const { sheet } = await openSheet(t, "AUG");
  const field = sheet.getByLabel("You pay, in USDC");
  await sheet.getByRole("button", { name: "Max", exact: true }).tap();
  assert.match(await field.evaluate((input) => (input.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ")), /Whole balance/);
});

test("a chart drawn anew stands over the sheet too, and a phone on its side gets its own heights back", async (t) => {
  const { page, plot, sheet, close } = await openSheet(t, "AUG");
  const { height } = (await plot.boundingBox())!;
  const copy = await plot.evaluateHandle((element: HTMLElement) => { const next = element.cloneNode(false) as HTMLElement; element.after(next); return next; });
  assert.equal(await copy.evaluate((element) => element.getBoundingClientRect().height), height);
  await copy.evaluate((element) => element.remove());
  await page.setViewportSize({ width: 659, height: 760 });
  await page.waitForFunction(() => document.querySelector<HTMLElement>("[data-coin-page]")!.style.getPropertyValue("--chart-above") !== "");
  const [chart, box] = [(await plot.boundingBox())!, (await sheet.boundingBox())!];
  assert.ok(Math.abs(chart.y + chart.height - box.y) <= 1, `it ends at the sheet: ${chart.y + chart.height} and ${box.y}`);
  await close();
  const standing = () => plot.evaluate((element: HTMLElement) => ({ height: element.offsetHeight, margin: getComputedStyle(element).marginBottom }));
  const closed = await standing();
  await page.reload();
  await plot.waitFor({ timeout: 60_000 });
  // A page that just loaded may replace its chart as it is read.
  await eventually(async () => isDeepStrictEqual(await standing(), closed), "as the page would be had it opened that way");
});

test("the fees' total stands by the button, and one tap lists each fee and the least you get", async (t) => {
  const { sheet, type } = await openSheet(t, "MOON");
  await type("5");
  const total = sheet.getByRole("button", { name: /^Fees/ });
  await sheet.getByRole("button", { name: "Buy 5 SUI of MOON" }).waitFor();
  // In SUI until SUI's price is read.
  await eventually(async () => (await total.innerText()).replace(/\s+/g, " ") === "Fees $0.16", "the total in dollars");
  await total.tap();
  const list = sheet.getByLabel("Fees and terms");
  for (const label of ["You get at least", "Curve fee", "Network fee", "Exchange rate", "Max slippage"]) assert.ok(await list.getByText(label, { exact: true }).isVisible(), label);
  assert.equal(await sheet.locator("[data-keypad-keys]").count(), 0);
  await total.tap();
  await sheet.locator("[data-keypad-keys]").waitFor();
});

test("on the narrowest phone a long fee total stands clear of the coin, and moves no key", async (t) => {
  const { page, sheet, type } = await openSheet(t, "AUG", { width: 320, height: 568 });
  await sheet.getByRole("tab", { name: "Limit" }).tap();
  await sheet.getByRole("button", { name: /^Pay with/ }).tap();
  const picker = page.getByRole("dialog", { name: "Select payment coin" });
  await picker.getByRole("button", { name: "USDC", exact: true }).tap();
  await picker.waitFor({ state: "hidden" });
  await sheet.locator("input[data-keypad]").first().tap();
  const zero = sheet.getByRole("button", { name: "0", exact: true });
  await zero.waitFor();
  const was = await top(zero);
  await type("12");
  // The order swaps first, and what the pools take is not known before the press.
  const total = sheet.getByRole("button", { name: /^Fees .*pool fee$/ });
  await total.waitFor();
  assert.equal(await top(zero), was);
  const [coin, fees] = [(await sheet.getByRole("button", { name: /^Pay with/ }).boundingBox())!, (await total.boundingBox())!];
  assert.ok(coin.x + coin.width <= fees.x, `${coin.x + coin.width} and ${fees.x}`);
});

test("the tabs, the button and the sheet stay where they are for every side, order and amount", async (t) => {
  const { page, sheet, type } = await openSheet(t, "AUG");
  const places = async () => [await top(sheet), await top(sheet.getByRole("tab", { name: "Buy", exact: true })), await top(sheet.locator("[data-trade], [data-trade-action] button").last())];
  const still = await places();
  await type("5");
  assert.deepEqual(await places(), still, "an amount");
  for (const tab of ["Limit", "DCA", "Sell", "Market"]) {
    await sheet.getByRole("tab", { name: tab, exact: true }).tap();
    await page.waitForTimeout(200);
    assert.deepEqual(await places(), still, tab);
  }
  assert.equal(await sheet.locator("[data-transaction-form]").evaluate((form) => form.scrollHeight - form.clientHeight), 0, "a market trade never scrolls");
});

test("an order's keys come with the field that is pressed, wherever the finger lifts, and leave with a press elsewhere", async (t) => {
  const { sheet, type } = await openSheet(t, "AUG");
  await sheet.getByRole("tab", { name: "Limit", exact: true }).tap();
  const keys = sheet.locator("[data-keypad-keys]");
  await keys.waitFor({ state: "detached" });
  const target = sheet.locator('input[id$="-order-target"]');
  await target.tap();
  await keys.waitFor();
  await target.evaluate((field: HTMLInputElement) => field.select());
  await type("20000");
  assert.equal((await target.inputValue()).replace(",", ""), "20000");
  await sheet.getByRole("radio", { name: "day" }).or(sheet.getByRole("button", { name: "day" })).first().tap();
  await keys.waitFor({ state: "detached" });
});

for (const width of [320, 375]) test(`${width}: while the last buy may still go through, the first press only asks, a low payout still shows, and nothing moves or is cut`, async (t) => {
  const { page, sheet, type } = await openSheet(t, "AUG", { width, height: 553, openBuy: true });
  // Two fifths of the money would be lost. Astra, 2026-12-31: the word about the last buy stood in place of that warning.
  await page.route("**/api/social/trades/quote", async (route) => {
    const response = await route.fetch();
    const quote = await response.json();
    await route.fulfill({ response, json: { ...quote, amount_out_usd: (Number(quote.amount_in_usd) * .6).toFixed(2), price_impact_bps: 2_300 } });
  });
  const zero = sheet.getByRole("button", { name: "0", exact: true });
  await type("5");
  const buy = sheet.locator("[data-trade]");
  const still = [await top(zero), await top(buy)];
  await sheet.getByText("Your last buy may still go through").waitFor({ timeout: 45_000 });
  const warning = sheet.locator("[data-trade-panel=pay] p").filter({ hasText: "Low payout" });
  await warning.waitFor();
  assert.match((await warning.textContent())!, /Price impact/);
  await buy.tap();
  await sheet.getByRole("button", { name: "You may buy twice. Confirm buy" }).waitFor();
  assert.ok(await warning.isVisible(), "beside the word about the last buy");
  assert.deepEqual([await top(zero), await top(buy)], still);
  // The narrowest phone needs one line more for both: the shares scroll by that much under the keys.
  const over = await sheet.locator("[data-transaction-form]").evaluate((form) => form.scrollHeight - form.clientHeight);
  assert.ok(over <= (width < 360 ? 16 : 0), `the message and the warning have room, but for ${over}px`);
  assert.equal(await page.getByRole("dialog").count(), 1, "no wallet was asked");
});

for (const [width, height] of [[320, 553], [320, 568], [360, 640], [375, 553], [390, 659], [430, 932], [760, 1024]] as const) test(`the whole trade fits ${width} by ${height}: no part is cut, hidden or too small to press`, async (t) => {
  const { page, sheet, type } = await openSheet(t, "MOON", { width, height });
  await type("5");
  const found = await sheet.evaluate((element) => {
    const edge = element.getBoundingClientRect();
    // A passing message stands over the top of the page for a few seconds, where a short phone's sheet begins.
    const under = (x: number, y: number) => document.elementsFromPoint(x, y).find((one) => one.closest("[data-sonner-toaster]") === null) ?? null;
    const buttons = [...element.querySelectorAll<HTMLElement>('[aria-label="Close"], [role="tab"], [data-transaction-form] button, [data-transaction-form] input')].filter((one) => one.getClientRects().length > 0);
    return {
      sides: [edge.left, edge.right, edge.bottom].map(Math.round),
      wrong: buttons.flatMap((one) => {
        const { x, y, width, height, right, bottom } = one.getBoundingClientRect();
        const hit = under(x + width / 2, y + height / 2);
        const reached = hit !== null && (one.contains(hit) || hit.contains(one));
        // Close and the tabs look smaller than what answers a finger.
        const middle = y + height / 2;
        const tall = height >= 43.5 || [-21, 21].every((off) => one.contains(under(x + width / 2, middle + off)));
        const wide = !one.matches('[aria-label="Close"], [role="tab"]') || width >= 43.5 || [-21, 21].every((off) => one.contains(under(x + width / 2 + off, middle)));
        // A balance is text that also copies its exact figure.
        return one.matches('[aria-label^="Copy full"]') || reached && x >= 0 && right <= innerWidth && bottom <= innerHeight && tall && wide ? [] : [`${one.getAttribute("aria-label") ?? one.textContent}: ${Math.round(width)} x ${Math.round(height)} at ${Math.round(x)}, ${Math.round(y)}`];
      }),
      across: [...element.querySelectorAll("*")].some((one) => one.scrollLeft > 0),
    };
  });
  assert.deepEqual(found, { sides: [0, width, height], wrong: [], across: false });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
});
