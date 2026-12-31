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
  return drawn(renderToStaticMarkup(<CoinFlow model={model} />));
};
/** One hour, which a page shows once it is picked: alone here, so nothing has to be pressed. */
const paintHour = (hour: FlowReading) => drawn(renderToStaticMarkup(<CoinFlow model={{ "1h": hour }} />));
const drawn = (html: string) => {
  const block = JSDOM.fragment(html).querySelector("[data-coin-flow]")!;
  const rects = [...block.querySelectorAll("[data-flow-bar] rect")].map((rect) => Number(rect.getAttribute("width")));
  const sides = block.querySelector("button:not([aria-pressed])")!;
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
  const trades = paintHour({ trades: { buys: 30, sells: 10 } });
  assert.deepEqual(trades.rects, [75, 25]);
  assert.equal(trades.said, "Last hour: 30 buys, 10 sells, by trades");
  assert.equal(trades.sides.textContent, "Buys 30By tradesSells 10");
  const dollars = paintHour({ trades: { buys: 30, sells: 10 }, dollars: DOLLARS });
  assert.deepEqual(dollars.rects, [25, 75]);
  assert.equal(dollars.said, "Last hour: 30 buys, $100, 10 sells, $300, Net −$200");
  assert.equal(dollars.sides.textContent, "Buys 30$100Net −$200Sells 10$300");
  // Reviewed at 662b51ae5: one sell without a price. The buys keep their dollars.
  const short = paintHour({ trades: { buys: 1, sells: 2 }, unpriced: 1, dollars: { ...DOLLARS, pricedIn: null, soldText: null, net: null } });
  assert.deepEqual(short.rects.map(Math.round), [33, 67]);
  assert.equal(short.sides.textContent, "Buys 1$100By tradesSells 2—");
  assert.equal(short.said, "Last hour: 1 buys, $100, 2 sells, dollars not known, by trades");
});

test("an answer says its time in the line and in words, and beside dollars at one rate that they are", () => {
  const hour = (dollars?: FlowDollars) => paintHour({ trades: { buys: 3, sells: 1 }, dollars, asOf: "12:04" });
  assert.equal(hour(DOLLARS).block.querySelector("p")!.textContent, "Last hourat the 12:04 SUI price");
  assert.equal(hour(DOLLARS).said, "Last hour, as of 12:04, in dollars at the 12:04 SUI price: 3 buys, $100, 1 sells, $300, Net −$200");
  for (const dollars of [undefined, { ...DOLLARS, pricedIn: null }]) assert.equal(hour(dollars).block.querySelector("p")!.textContent, "Last houras of 12:04");
  const outlived = paint({ ...UNKNOWN, asOf: "30 Dec" });
  assert.equal(outlived.sides.textContent, "Bought—as of 30 DecSold—");
  assert.equal(outlived.said, "Buys and sells not known, as of 30 Dec");
});

// Reviewed at 4e30f1a94: on a busy launch the day turned from Buys and Sells to Buyers and Sellers and back every minute.
test("the day has the same names and places whichever count it comes from, and no count that only one of them has", () => {
  const message: FlowReading = { move: 0, trades: { buys: 30, sells: 10 }, dollars: DOLLARS, asOf: "12:04" };
  const home: FlowReading = { move: 0, trades: null, dollars: { ...DOLLARS, buyers: null, sellers: null, pricedIn: null }, asOf: "12:04" };
  const [sent, counted] = [paint(message), paint(home)];
  assert.equal(sent.sides.textContent, "Bought$100Net −$200as of 12:04Sold$300");
  assert.equal(sent.said, "Last 24 hours, as of 12:04: bought $100, sold $300, Net −$200");
  assert.equal(sent.block.outerHTML, counted.block.outerHTML);
  const short = { soldText: null, net: null };
  const [sentShort, countedShort] = [message, home].map((day) => paint({ ...day, dollars: { ...day.dollars!, ...short } }));
  assert.equal(sentShort!.sides.textContent, "Bought$100Some unpricedas of 12:04Sold—");
  assert.equal(sentShort!.said, "Last 24 hours, as of 12:04: bought $100, sold dollars not known, some trades have no price");
  assert.deepEqual(sentShort!.rects, []);
  assert.equal(sentShort!.block.outerHTML, countedShort!.block.outerHTML);
});

test("a coin with a count of its day alone has the day's name where the buttons stand, and one nobody counts has no block", () => {
  const html = (model: CoinFlowModel) => JSDOM.fragment(renderToStaticMarkup(<CoinFlow model={model} />));
  const day = html({ "24h": { trades: { buys: 456, sells: 727 }, asOf: "12:04" } });
  assert.equal(day.querySelector('[role="group"]'), null);
  assert.equal(day.textContent, "Last 24 hoursas of 12:04Bought456 tradesBy tradesSold727 trades");
  assert.doesNotMatch(day.textContent!, /—/);
  assert.equal(html({ "24h": { trades: { buys: 0, sells: 0 }, asOf: "12:04" } }).textContent, "Last 24 hoursas of 12:04Bought0 tradesSold0 trades");
  assert.equal(html({}).childNodes.length, 0);
});

test("a move of any size stays within seven characters", () => {
  const moves = { [-9_999]: "−99.99%", 12_345: "+123.5%", [-99_990]: "−999.9%", 99_999: "+1,000%", 123_456: "+1,235%", 999_900: "+9,999%", 12_345_678: "+123K%" };
  for (const [bps, text] of Object.entries(moves)) assert.equal(paint(UNKNOWN, { move: Number(bps), trades: null }).block.querySelector('[role="group"] [data-direction]')!.textContent, text);
});

test("no answer is a dash, no trades is a zero, and neither draws a side of the bar", () => {
  const unknown = paint(UNKNOWN);
  assert.equal(unknown.sides.textContent, "Bought—Sold—");
  assert.equal(unknown.said, "Buys and sells not known");
  assert.deepEqual(unknown.rects, []);
  const none = paint({ move: 0, trades: { buys: 0, sells: 0 } });
  assert.equal(none.sides.textContent, "Bought0 tradesSold0 trades");
  assert.deepEqual(none.rects, []);
  // The bar's own box stays in both, so the block keeps its height.
  assert.ok(unknown.block.querySelector("[data-flow-bar]") && none.block.querySelector("[data-flow-bar]"));
});

test("a long count is shortened in sight and whole in words", () => {
  const trades = { buys: 123_456, sells: 1 };
  assert.equal(paintHour({ trades }).sides.textContent, "Buys 123KBy tradesSells 1");
  assert.equal(paint({ trades }).sides.textContent, "Bought123K tradesBy tradesSold1 trade");
  assert.equal(paint({ trades }).said, "Last 24 hours: 123,456 buys, 1 sells, by trades");
});

test("while the page wakes the block keeps its place and cannot be reached", () => {
  const html = JSDOM.fragment(renderToStaticMarkup(<CoinFlowSkeleton />)).firstElementChild!;
  assert.ok(html.matches("[aria-hidden][inert]"));
  assert.equal(html.querySelectorAll('[role="group"] button').length, 4);
  assert.doesNotMatch(html.textContent!, /—/);
});
