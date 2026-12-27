import assert from "node:assert/strict";
import test from "node:test";
import { MAX_DRAWINGS, plotValue, drawnPrice, type ChartDrawing } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import { coinDrawings, DRAWN_COINS, useCoinDrawings, withDrawings } from "./coin-drawings.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

const line = (id: string, price = 2): ChartDrawing => ({ id, tool: "line", points: [{ at: 1_000, price, unit: "usd", quote: "SUI" }] });

test("a price in dollars stands at its market cap, its dollar price and its price in the quote coin", () => {
  const point = line("a").points[0]!;
  assert.equal(plotValue(point, { dollar: true, quote: "SUI", rate: 4, coins: 1_000 }), 2_000);
  assert.equal(plotValue(point, { dollar: true, quote: "SUI", rate: 4, coins: 1 }), 2);
  assert.equal(plotValue(point, { dollar: false, quote: "SUI", rate: 4, coins: 1 }), 0.5);
  assert.equal(plotValue(point, { dollar: false, quote: "SUI", rate: null, coins: 1 }), null, "no rate, no place");
  assert.equal(plotValue(point, { dollar: true, quote: "SUI", rate: 4, coins: null }), null, "no supply, no market cap");
  assert.equal(drawnPrice(2_000, { dollar: true, quote: "SUI", rate: 4, coins: 1_000 }), 2);
});

test("a point placed on an old candle keeps to it in the other currency: that candle's rate, not today's", () => {
  const point = { at: 1_000, price: 0.5, unit: "quote", quote: "SUI", rate: 3 } as const;
  assert.equal(plotValue(point, { dollar: true, quote: "SUI", rate: 4, coins: 1 }), 1.5);
  assert.equal(plotValue({ ...point, unit: "usd", price: 1.5 }, { dollar: false, quote: "SUI", rate: 4, coins: 1 }), 0.5);
  assert.equal(plotValue(point, { dollar: false, quote: "USDC", rate: 1, coins: 1 }), null, "a price in SUI has no place on a USDC chart");
  assert.equal(plotValue(point, { dollar: true, quote: "USDC", rate: 1, coins: 1 }), null);
});

test("drawings are kept per coin, the newest coins only, and a broken one is dropped", () => {
  let saved = withDrawings("", "0x1::a::A", [line("a")]);
  saved = withDrawings(saved, "0x1::b::B", [line("b")]);
  assert.deepEqual(coinDrawings(saved, "0x1::a::A"), [line("a")]);
  assert.deepEqual(coinDrawings(withDrawings(saved, "0x1::a::A", []), "0x1::a::A"), []);
  for (let index = 0; index < DRAWN_COINS; index++) saved = withDrawings(saved, `0x2::c${index}::C`, [line("c")]);
  assert.deepEqual(coinDrawings(saved, "0x1::a::A"), []);
  assert.equal(Object.keys(JSON.parse(saved)).length, DRAWN_COINS);
  assert.equal(coinDrawings(withDrawings("", "x", Array.from({ length: MAX_DRAWINGS + 5 }, (_, index) => line(String(index)))), "x").length, MAX_DRAWINGS);
  const broken = JSON.stringify({ x: [line("ok"), { ...line("tool"), tool: "arrow" }, { ...line("nan"), points: [{ ...line("nan").points[0], price: null }] }, { ...line("unit"), points: [{ ...line("unit").points[0], unit: "eur" }] }, { ...line("few"), tool: "trend" }, 4, null] });
  assert.deepEqual(coinDrawings(broken, "x"), [line("ok")]);
  const newer = { ...line("arrow"), tool: "arrow" };
  const kept = withDrawings(JSON.stringify({ x: [line("a"), newer] }), "x", []);
  assert.deepEqual(JSON.parse(kept), { x: [newer] }, "a tool from a newer version is not this page's to remove");
  for (const text of ["", "{", "[]", "null", "4"]) assert.deepEqual(coinDrawings(text, "x"), []);
  assert.deepEqual(coinDrawings("{}", "constructor"), []);
});

test("a drawing shows at once, survives another tab's write, and stays on the page when nothing can be saved", async (t) => {
  window.localStorage.clear();
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.localStorage.clear(); });
  let read: ReturnType<typeof useCoinDrawings> = [[], () => {}];
  function Probe() { read = useCoinDrawings("coin"); return null; }
  await act(async () => root.render(<Probe />));
  await act(async () => read[1](all => [...all, line("mine")]));
  assert.deepEqual(read[0], [line("mine")]);
  const key = "blast.coin-chart.drawings";
  await act(async () => {
    window.localStorage.setItem(key, withDrawings(window.localStorage.getItem(key)!, "coin", [line("mine"), line("theirs")]));
    window.dispatchEvent(new dom.window.StorageEvent("storage", { key }));
  });
  await act(async () => read[1](all => all.filter(({ id }) => id !== "mine")));
  assert.deepEqual(read[0], [line("theirs")]);
  t.mock.method(dom.window.Storage.prototype, "setItem", () => { throw new Error("full"); });
  await act(async () => read[1](all => [...all, line("unsaved")]));
  assert.deepEqual(read[0], [line("theirs"), line("unsaved")]);
  t.mock.restoreAll();
  // Another tab saves another coin meanwhile. This tab's next save keeps both.
  window.localStorage.setItem(key, withDrawings(window.localStorage.getItem(key)!, "other", [line("other")]));
  await act(async () => { window.dispatchEvent(new dom.window.StorageEvent("storage", { key })); });
  assert.deepEqual(read[0], [line("theirs"), line("unsaved")]);
  await act(async () => read[1](all => [...all, line("last")]));
  const all = window.localStorage.getItem(key)!;
  assert.deepEqual(coinDrawings(all, "other"), [line("other")]);
  assert.deepEqual(coinDrawings(all, "coin"), [line("theirs"), line("unsaved"), line("last")]);
  // The same coin in both tabs: a change that could not be saved is made again on what the other tab saved.
  t.mock.method(dom.window.Storage.prototype, "setItem", () => { throw new Error("full"); });
  await act(async () => read[1](drawn => drawn.filter(({ id }) => id !== "last")));
  t.mock.restoreAll();
  window.localStorage.setItem(key, withDrawings(all, "coin", [...coinDrawings(all, "coin"), line("later")]));
  await act(async () => { window.dispatchEvent(new dom.window.StorageEvent("storage", { key })); });
  await act(async () => read[1](drawn => [...drawn, line("end")]));
  assert.deepEqual(coinDrawings(window.localStorage.getItem(key)!, "coin").map(({ id }) => id), ["theirs", "unsaved", "later", "end"]);
});
