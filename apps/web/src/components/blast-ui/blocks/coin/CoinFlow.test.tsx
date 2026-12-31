import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import type { CoinFlowModel, FlowDollars, FlowReading } from "./flow-windows.ts";

const UNKNOWN: FlowReading = { move: null, trades: null };
const DOLLARS: FlowDollars = { bought: 100, sold: 300, boughtText: "$100", soldText: "$300", netText: "Net −$200", buyers: 4, sellers: 1, unpriced: 2 };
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

test("the bar weighs trades until the page knows their dollars, and the words say the same two sides", () => {
  const trades = paint({ move: 0, trades: { buys: 30, sells: 10 } });
  assert.deepEqual(trades.rects, [75, 25]);
  assert.equal(trades.said, "Last 24 hours: 30 buys, 10 sells");
  const dollars = paint({ move: 0, trades: { buys: 30, sells: 10 }, dollars: DOLLARS });
  assert.deepEqual(dollars.rects, [25, 75]);
  assert.equal(dollars.said, "Last 24 hours: 30 buys, $100, 10 sells, $300, Net −$200");
  assert.equal(dollars.sides.textContent, "Buys30$100Net −$200Sells10$300");
});

test("dollars the server did not give are a dash on both sides, and the last trades never pass for the day", () => {
  const counted = paint({ move: 0, trades: { buys: 3, sells: 17 } });
  assert.equal(counted.sides.textContent, "Buys3—Sells17—");
  const last = paint({ move: 0, trades: { buys: 3, sells: 17 }, dollars: DOLLARS, lastTrades: 20 });
  assert.equal(last.sides.textContent, "Buys3$100Last 20 tradesSells17$300");
  assert.match(last.said!, /^Last 20 trades: 3 buys/);
});

test("a window that ended before now says when, in the middle and in words", () => {
  for (const dollars of [DOLLARS, undefined]) {
    const { sides, said, rects } = paint({ move: 0, trades: { buys: 3, sells: 1 }, dollars, upTo: "09:05" });
    assert.equal(sides.textContent, dollars ? "Buys3$100Up to 09:05Sells1$300" : "Buys3—Up to 09:05Sells1—");
    assert.match(said!, /^Last 24 hours up to 09:05: 3 buys/);
    assert.equal(rects.length, 2);
  }
});

test("a move of any size stays within seven characters", () => {
  const moves = { [-9_999]: "−99.99%", 12_345: "+123.5%", [-99_990]: "−999.9%", 99_999: "+1,000%", 123_456: "+1,235%", 999_900: "+9,999%", 12_345_678: "+123K%" };
  for (const [bps, text] of Object.entries(moves)) assert.equal(paint(UNKNOWN, { move: Number(bps), trades: null }).block.querySelector('[role="group"] [data-direction]')!.textContent, text);
});

test("no answer is a dash, no trades is a zero, and neither draws a side of the bar", () => {
  const unknown = paint(UNKNOWN);
  assert.equal(unknown.sides.textContent, "Buys—Sells—");
  assert.equal(unknown.said, "Buys and sells not known");
  assert.deepEqual(unknown.rects, []);
  const none = paint({ move: 0, trades: { buys: 0, sells: 0 } });
  assert.equal(none.sides.textContent, "Buys0—Sells0—");
  assert.deepEqual(none.rects, []);
  // The bar's own box stays in both, so the block keeps its height.
  assert.ok(unknown.block.querySelector("[data-flow-bar]") && none.block.querySelector("[data-flow-bar]"));
});

test("a long count is shortened in sight and whole in words", () => {
  const { sides, said } = paint({ move: 0, trades: { buys: 123_456, sells: 9_999 } });
  assert.equal(sides.textContent, "Buys123K—Sells9,999—");
  assert.equal(said, "Last 24 hours: 123,456 buys, 9,999 sells");
});

test("while the page wakes the block keeps its place and cannot be reached", () => {
  const html = JSDOM.fragment(renderToStaticMarkup(<CoinFlowSkeleton />)).firstElementChild!;
  assert.ok(html.matches("[aria-hidden][inert]"));
  assert.equal(html.querySelectorAll('[role="group"] button').length, 4);
  assert.doesNotMatch(html.textContent!, /—/);
});
