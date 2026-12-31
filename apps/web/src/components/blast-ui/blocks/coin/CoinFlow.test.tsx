import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import { CoinPageRanges } from "./coin-returns.ts";
import type { CoinFlowModel, FlowDollars, FlowReading } from "./flow-windows.ts";

const UNKNOWN: FlowReading = { move: null, trades: null };
const DOLLARS: FlowDollars = { boughtText: "$100", soldText: "$300", net: { bought: 100, sold: 300, text: "Net −$200" }, buyers: 4, sellers: 1, pricedIn: "SUI" };
const paint = (day: FlowReading, rest: FlowReading = UNKNOWN) => {
  const model: CoinFlowModel = { "5m": rest, "1h": rest, "6h": rest, "24h": day };
  const block = JSDOM.fragment(renderToStaticMarkup(<CoinFlow model={model} />)).querySelector("[data-coin-flow]")!;
  const rects = [...block.querySelectorAll("[data-flow-bar] rect")].map((rect) => Number(rect.getAttribute("width")));
  const sides = block.querySelector("button[aria-label*='uys']")!;
  return { block, rects, sides, said: sides.getAttribute("aria-label") };
};

test("the block opens on the day, with every window's move in reach", () => {
  const { block } = paint({ move: 35, trades: { buys: 456, sells: 727 } }, { move: -138, trades: { buys: 7, sells: 10 } });
  const windows = [...block.querySelectorAll('[role="group"] button')];
  assert.deepEqual(windows.map((one) => one.textContent), ["5m−1.38%", "1h−1.38%", "6h−1.38%", "24h+0.35%"]);
  assert.deepEqual(windows.map((one) => one.getAttribute("aria-pressed")), ["false", "false", "false", "true"]);
  assert.deepEqual([...block.querySelectorAll("[data-direction]")].map((one) => one.getAttribute("data-direction")), ["down", "down", "down", "up"]);
});

// Reviewed at c0a4848b6: +10% from before a trade stood in the block while the page had withheld it.
test("on a coin's page an hour, 6 and 24 hours have the page's move, or its dash, and never the message's instead", () => {
  const reading: FlowReading = { move: 1_000, trades: { buys: 7, sells: 10 } };
  const html = renderToStaticMarkup(<CoinPageRanges value={{ "1h": -1_000, "6h": null, "24h": 50 }}><CoinFlow model={{ "5m": reading, "1h": reading, "6h": reading, "24h": reading }} /></CoinPageRanges>);
  assert.deepEqual([...JSDOM.fragment(html).querySelectorAll('[role="group"] button')].map((one) => one.textContent), ["5m+10.00%", "1h−10.00%", "6h—", "24h+0.50%"]);
});

test("the bar weighs dollars when every trade has them, and trades otherwise, and the line says which", () => {
  const trades = paint({ move: 0, trades: { buys: 30, sells: 10 } });
  assert.deepEqual(trades.rects, [75, 25]);
  assert.equal(trades.said, "Last 24 hours: 30 buys, 10 sells, by trades");
  assert.equal(trades.sides.textContent, "Buys 30By tradesSells 10");
  const dollars = paint({ move: 0, trades: { buys: 30, sells: 10 }, dollars: DOLLARS });
  assert.deepEqual(dollars.rects, [25, 75]);
  assert.equal(dollars.said, "Last 24 hours: 30 buys, $100, 10 sells, $300, Net −$200");
  assert.equal(dollars.sides.textContent, "Buys 30$100Net −$200Sells 10$300");
});

test("one sell without a price: the buys keep their dollars, and the bar weighs trades", () => {
  // Reviewed at 662b51ae5.
  const day: FlowReading = { move: 0, trades: { buys: 1, sells: 2 }, unpriced: 1, dollars: { ...DOLLARS, pricedIn: null, boughtText: "$100", soldText: null, net: null } };
  const { rects, sides, said } = paint(day);
  assert.deepEqual(rects.map(Math.round), [33, 67]);
  assert.equal(sides.textContent, "Buys 1$100By tradesSells 2—");
  assert.equal(said, "Last 24 hours: 1 buys, $100, 2 sells, dollars not known, by trades");
});

test("an answer says its time in the line and in words, and beside dollars at one rate that they are", () => {
  for (const dollars of [DOLLARS, undefined]) {
    const { sides, said } = paint({ move: 0, trades: { buys: 3, sells: 1 }, dollars, asOf: "12:04" });
    assert.equal(sides.textContent, dollars ? "Buys 3$100Net −$200at the 12:04 SUI priceSells 1$300" : "Buys 3By tradesas of 12:04Sells 1");
    assert.ok(said!.startsWith(`Last 24 hours, as of 12:04${dollars ? ", in dollars at the 12:04 SUI price" : ""}: 3 buys`), said!);
  }
  const own = paint({ move: 0, trades: { buys: 3, sells: 1 }, dollars: { ...DOLLARS, pricedIn: null }, asOf: "12:04" });
  assert.equal(own.sides.textContent, "Buys 3$100Net −$200as of 12:04Sells 1$300", "each trade at its own time's price needs no word");
  const outlived = paint({ ...UNKNOWN, asOf: "30 Dec" });
  assert.equal(outlived.sides.textContent, "Buys —as of 30 DecSells —");
  assert.equal(outlived.said, "Buys and sells not known, as of 30 Dec");
});

test("a coin with a count of its day alone has the day's name where the buttons stand, and one nobody counts has no block", () => {
  const html = (model: CoinFlowModel) => JSDOM.fragment(renderToStaticMarkup(<CoinFlow model={model} />));
  const day = html({ "24h": { trades: { buys: 456, sells: 727 }, asOf: "12:04" } });
  assert.equal(day.querySelector('[role="group"]'), null);
  assert.equal(day.textContent, "Last 24 hoursas of 12:04Buys 456By tradesSells 727");
  assert.doesNotMatch(day.textContent!, /—/);
  assert.equal(html({ "24h": { trades: { buys: 0, sells: 0 }, asOf: "12:04" } }).textContent, "Last 24 hoursas of 12:04Buys 0Sells 0");
  assert.equal(html({}).childNodes.length, 0);
});

test("a move of any size stays within seven characters", () => {
  const moves = { [-9_999]: "−99.99%", 12_345: "+123.5%", [-99_990]: "−999.9%", 99_999: "+1,000%", 123_456: "+1,235%", 999_900: "+9,999%", 12_345_678: "+123K%" };
  for (const [bps, text] of Object.entries(moves)) assert.equal(paint(UNKNOWN, { move: Number(bps), trades: null }).block.querySelector('[role="group"] [data-direction]')!.textContent, text);
});

test("no answer is a dash, no trades is a zero, and neither draws a side of the bar", () => {
  const unknown = paint(UNKNOWN);
  assert.equal(unknown.sides.textContent, "Buys —Sells —");
  assert.equal(unknown.said, "Buys and sells not known");
  assert.deepEqual(unknown.rects, []);
  const none = paint({ move: 0, trades: { buys: 0, sells: 0 } });
  assert.equal(none.sides.textContent, "Buys 0Sells 0");
  assert.deepEqual(none.rects, []);
  // The bar's own box stays in both, so the block keeps its height.
  assert.ok(unknown.block.querySelector("[data-flow-bar]") && none.block.querySelector("[data-flow-bar]"));
});

test("a long count is shortened in sight and whole in words", () => {
  const { sides, said } = paint({ move: 0, trades: { buys: 123_456, sells: 9_999 } });
  assert.equal(sides.textContent, "Buys 123KBy tradesSells 9,999");
  assert.equal(said, "Last 24 hours: 123,456 buys, 9,999 sells, by trades");
});

test("while the page wakes the block keeps its place and cannot be reached", () => {
  const html = JSDOM.fragment(renderToStaticMarkup(<CoinFlowSkeleton />)).firstElementChild!;
  assert.ok(html.matches("[aria-hidden][inert]"));
  assert.equal(html.querySelectorAll('[role="group"] button').length, 4);
  assert.doesNotMatch(html.textContent!, /—/);
});

test("a day known in dollars alone counts who is on each side, and has no net or bar when some trades have no price", () => {
  const drawn = (over: Partial<FlowReading> = {}) => {
    const day: FlowReading = { trades: null, asOf: "12:04", partial: false, dollars: { ...DOLLARS, pricedIn: null }, ...over };
    const block = JSDOM.fragment(renderToStaticMarkup(<CoinFlow model={{ "24h": day }} />)).querySelector("[data-coin-flow]")!;
    return [block.textContent, [...block.querySelectorAll("[data-flow-bar] rect")].map((rect) => Number(rect.getAttribute("width"))), block.querySelector("button")!.getAttribute("aria-label")];
  };
  assert.deepEqual(drawn(), ["Last 24 hoursas of 12:04Buyers 4$100Net −$200Sellers 1$300", [25, 75], "Last 24 hours, as of 12:04: 4 buyers, $100, 1 seller, $300, Net −$200"]);
  assert.deepEqual(drawn({ partial: true, dollars: { ...DOLLARS, pricedIn: null, net: null, soldText: null } }),
    ["Last 24 hoursas of 12:04Buyers 4$100Some unpricedSellers 1—", [], "Last 24 hours, as of 12:04: 4 buyers, $100, 1 seller, dollars not known, some trades have no price"]);
});
