import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import type { CoinFlowModel, FlowDollars, FlowReading } from "./flow-windows.ts";

const UNKNOWN: FlowReading = { move: null, trades: null };
const DOLLARS: FlowDollars = { bought: 100, sold: 300, boughtText: "$100", soldText: "$300", netText: "Net −$200", buyers: 4, sellers: 1, ownRates: false };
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

test("one sell without a price: $100 against $1 never reads 99% buying", () => {
  // Reviewed at 662b51ae5.
  const day: FlowReading = { move: 0, trades: { buys: 1, sells: 2 }, unpriced: 1, dollars: { ...DOLLARS, bought: 100, sold: 1, boughtText: "$100", soldText: "$1", netText: "Net +$99" } };
  const { rects, sides } = paint(day);
  assert.deepEqual(rects.map(Math.round), [33, 67]);
  assert.equal(sides.textContent, "Buys 1By tradesSells 2");
});

test("an answer that is not live says its time in the line and in words, for whichever window is picked", () => {
  for (const dollars of [DOLLARS, undefined]) {
    const { sides, said } = paint({ move: 0, trades: { buys: 3, sells: 1 }, dollars, asOf: "12:04" });
    assert.equal(sides.textContent, dollars ? "Buys 3$100Net −$200as of 12:04Sells 1$300" : "Buys 3By tradesas of 12:04Sells 1");
    assert.match(said!, /^Last 24 hours, as of 12:04: 3 buys/);
  }
});

test("a coin with a count of its day alone has the day's name where the buttons stand, and one nobody counts has no block", () => {
  const html = (model: CoinFlowModel) => JSDOM.fragment(renderToStaticMarkup(<CoinFlow model={model} />));
  const day = html({ "24h": { trades: { buys: 456, sells: 727 }, asOf: "12:04" } });
  assert.equal(day.querySelector('[role="group"]'), null);
  assert.equal(day.textContent, "Last 24 hoursas of 12:04Buys 456By tradesSells 727");
  assert.doesNotMatch(day.textContent!, /—/);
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

test("the header leaves the day's move out only while the block has it", () => {
  const css = readFileSync(new URL("./bonding-coin.module.css", import.meta.url), "utf8");
  assert.match(css, /^\s*\.page\[data-coin-page\]:has\(\[data-day-move\]\) \{ --header-move: none; \}$/m);
  assert.match(css, /\.capPrice \.priceChange:not\(:has\(\[data-short-period\]\)\) \{ display: var\(--header-move, inline\); \}$/m);
  const marks = (move: number | null | undefined) => renderToStaticMarkup(<CoinFlow model={{ "5m": { trades: null, move }, "24h": { trades: null, move } }} />).includes("data-day-move");
  assert.deepEqual([undefined, 35, null].map(marks), [true, true, false], "waiting, known, and nowhere to be had");
  assert.ok(!renderToStaticMarkup(<CoinFlow model={{ "24h": { trades: { buys: 456, sells: 727 }, asOf: "12:04" } }} />).includes("data-day-move"), "a listed coin's block has its trades alone");
});
