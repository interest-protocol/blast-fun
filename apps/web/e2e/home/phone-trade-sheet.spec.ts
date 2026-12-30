import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator } from "playwright-core";

import { COINS, openHome } from "../lib/home.ts";

/** The coin's page on a phone, its trade sheet opened by Buy. No wallet signs anything here. */
async function openSheet(t: TestContext, coin: "AUG" | "MOON", { width = 390, height = 659, reducedMotion = true } = {}) {
  const home = await openHome(t, { frame: "phone", path: `/coin/${encodeURIComponent(COINS[coin]!.coinType)}`, signedIn: true, reducedMotion });
  const { page } = home;
  await page.setViewportSize({ width, height });
  const plot = page.locator("[data-kline-plot][data-timing-state=settled]").first();
  await plot.waitFor({ timeout: 60_000 });
  const buy = page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Buy", exact: true });
  const before = await plot.evaluate((element: HTMLElement) => ({ height: element.offsetHeight, room: element.offsetHeight + parseFloat(getComputedStyle(element).marginBottom), scroll: scrollY }));
  await buy.tap();
  const sheet = page.getByRole("dialog", { name: /Trade/ });
  await sheet.locator("[data-keypad-keys]").waitFor({ timeout: 30_000 });
  const type = async (keys: string) => { for (const key of keys) await sheet.getByRole("button", { name: key === "." ? "Decimal point" : key, exact: true }).tap(); };
  return { ...home, plot, sheet, before, type, close: () => page.keyboard.press("Escape").then(() => sheet.waitFor({ state: "hidden" })) };
}
const top = async (target: Locator) => Math.round((await target.boundingBox())!.y);

test("the live chart stands whole between the coin's header and the trade sheet, and closing puts the page back", async (t) => {
  const { page, plot, sheet, before, close } = await openSheet(t, "AUG");
  const [bar, chart, box] = [(await page.locator('[data-coin-bar="shown"]').boundingBox())!, (await plot.boundingBox())!, (await sheet.boundingBox())!];
  assert.equal(Math.round(chart.y), Math.round(bar.y + bar.height), "it starts under the header");
  assert.ok(Math.abs(chart.y + chart.height - box.y) <= 1, `it ends at the sheet: ${chart.y + chart.height} and ${box.y}`);
  assert.ok(chart.height >= 72);
  assert.equal(await sheet.evaluate((element) => getComputedStyle(element.parentElement!.querySelector(".k-scrim")!).backgroundImage + getComputedStyle(element.parentElement!.querySelector(".k-scrim")!).backgroundColor), "nonergba(0, 0, 0, 0)", "and keeps its light");
  await close();
  await page.waitForFunction((was) => scrollY === was, before.scroll);
  assert.deepEqual(await plot.evaluate((element: HTMLElement) => ({ height: element.offsetHeight, room: element.offsetHeight + parseFloat(getComputedStyle(element).marginBottom), scroll: scrollY })), before);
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

test("the fees' total stands by the button, and one tap lists each fee and the least you get", async (t) => {
  const { sheet, type } = await openSheet(t, "MOON");
  await type("5");
  const total = sheet.getByRole("button", { name: /^Fees/ });
  await sheet.getByRole("button", { name: "Buy 5 SUI of MOON" }).waitFor();
  assert.equal((await total.innerText()).replace(/\s+/g, " "), "Fees $0.16");
  await total.tap();
  const list = sheet.getByLabel("Fees and terms");
  for (const label of ["You get at least", "Curve fee", "Network fee", "Exchange rate", "Max slippage"]) assert.ok(await list.getByText(label, { exact: true }).isVisible(), label);
  assert.equal(await sheet.locator("[data-keypad-keys]").count(), 0);
  await total.tap();
  await sheet.locator("[data-keypad-keys]").waitFor();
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

for (const [width, height] of [[320, 568], [375, 553], [390, 659], [430, 932], [760, 1024]] as const) test(`the whole trade fits ${width} by ${height}: no part is cut, hidden or too small to press`, async (t) => {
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
        // A balance is text that also copies its exact figure.
        return one.matches('[aria-label^="Copy full"]') || reached && x >= 0 && right <= innerWidth && bottom <= innerHeight && tall ? [] : [`${one.getAttribute("aria-label") ?? one.textContent}: ${Math.round(width)} x ${Math.round(height)} at ${Math.round(x)}, ${Math.round(y)}`];
      }),
      across: [...element.querySelectorAll("*")].some((one) => one.scrollLeft > 0),
    };
  });
  assert.deepEqual(found, { sides: [0, width, height], wrong: [], across: false });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
});
