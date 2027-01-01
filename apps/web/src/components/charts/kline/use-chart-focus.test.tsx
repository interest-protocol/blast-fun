import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Chart } from "klinecharts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { PersonTrade } from "./people-bubbles.ts";

installTestDom();
const { act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartCandles, ChartMoment } = await import("#web/components/launchpad/chart/chart-focus.ts");
const { traderFills, useCandleTap, useMomentMark, withTrader } = await import("./use-chart-focus.ts");

const ADA = "0xada", BOB = "0xb0b";
const trade = (id: string, address: string, more: Partial<PersonTrade> = {}) => ({ id, address, timestampMs: 1_000, side: "buy", usd: 5, labels: [], ...more }) as PersonTrade;

test("an open trader's trades are all marked once, beside the marks that were on", () => {
  const trader = { address: ADA, name: "Ada", averageBuyUsd: "0.01", fills: [
    { id: "9", timestampMs: 9_000, side: "sell" as const, usd: "0.4", tokens: "70" }, { id: "2", timestampMs: 2_000, side: "buy" as const, usd: null, tokens: null },
  ] };
  const paid = trade("2", ADA, { quote: 3n });
  // "7" is a trade their list has not loaded: the mark follows the list.
  const marks = withTrader([paid, trade("7", ADA), trade("3", BOB)], { trader, fills: traderFills(trader) });
  assert.deepEqual(marks.map(({ id }) => id), ["3", "9", "2"]);
  assert.deepEqual(marks[2], paid, "what the chart knew of the trade stays");
  assert.deepEqual([marks[1]!.usd, marks[1]!.meme, marks[1]!.side], [0.4, 70n, "sell"]);
});

// This fails if a trade recorded without dollars reads $100 or <$0.01 depending on which layers are on.
test("an open trader's trade says the same dollars whatever the filter shows", () => {
  const trader = { address: ADA, name: "Ada", averageBuyUsd: null, fills: [
    { id: "2", timestampMs: 2_000, side: "buy" as const, usd: "100", tokens: "70" }, { id: "1", timestampMs: 1_000, side: "buy" as const, usd: null, tokens: "7" },
  ] };
  const open = { trader, fills: traderFills(trader) };
  const known = [trade("2", ADA, { usd: Number.MIN_VALUE, quote: 100_000_000n }), trade("1", ADA, { usd: 5, quote: 5n })];
  const shown = withTrader(known, open, known), hidden = withTrader([], open, known);
  assert.deepEqual(shown, hidden);
  assert.deepEqual(shown.map(({ usd, quote }) => [usd, quote]), [[100, 100_000_000n], [5, 5n]]);
});

/** A plot 100 px wide with three one-minute candles 20 px apart. */
async function mount(t: TestContext) {
  const said: string[] = [];
  const stepped = { at: null as number | null };
  const bars = [60_000, 120_000, 180_000].map(timestamp => ({ timestamp, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  const pane = { getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 50 }) };
  const chart = { getDom: () => pane, getDataList: () => bars, convertFromPixel: ([{ x }]: [{ x: number }]) => [{ dataIndex: Math.floor(x / 20) }] } as unknown as Chart;
  function Plot({ asked }: Readonly<{ asked: boolean }>) {
    const host = useRef<HTMLDivElement>(null);
    useCandleTap(host, useRef(chart), bars, "1m", () => stepped.at);
    return <div ref={host} tabIndex={0} data-plot={asked} />;
  }
  const offer = () => { said.push("offer"); return () => { said.push("undo"); }; };
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = (asked: boolean) => act(async () => root.render(<ChartCandles value={{
    offered: true, asked, offer, ask() {}, cancel: () => said.push("cancel"), show: (from, to) => said.push(`${from}-${to}`),
  }}><Plot asked={asked} /></ChartCandles>));
  t.after(() => act(async () => root.unmount()));
  await draw(true);
  const plot = document.querySelector<HTMLElement>("[data-plot]")!;
  const press = (type: string, x: number) => plot.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 10, isPrimary: true } as PointerEventInit));
  return { said, stepped, draw, plot, press };
}

test("a press on a candle gives its trades from its first to its last millisecond, and a drag gives none", async t => {
  const { said, draw, plot, press } = await mount(t);
  assert.deepEqual(said, ["offer"]);
  assert.equal(plot.dataset.asked, "");
  press("pointerdown", 25); press("pointerup", 26);
  assert.deepEqual(said.splice(1), ["120000-179999"]);
  press("pointerdown", 25); press("pointerup", 60);
  press("pointerdown", 90); press("pointerup", 90);
  assert.deepEqual(said.splice(1), [], "a drag, and the room after the newest candle");
  await draw(false);
  assert.equal(plot.dataset.asked, undefined);
  press("pointerdown", 25); press("pointerup", 25);
  assert.deepEqual(said.splice(1), [], "nothing was asked");
});

test("Enter takes the candle the arrow keys are on, and Escape asks for none", async t => {
  const { said, stepped, plot } = await mount(t);
  const key = (name: string) => plot.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  key("Enter");
  assert.deepEqual(said.splice(1), [], "no candle is read yet");
  stepped.at = 60_000;
  key("Enter"); key("Escape");
  assert.deepEqual(said.splice(1), ["60000-119999", "cancel"]);
});

test("a trade pressed in the list stays marked until another is asked for, and only on its own candle", async t => {
  let marks: unknown[] = [];
  const chart = { removeOverlay: () => { marks = []; }, createOverlay: ({ extendData, points }: { extendData: string; points: unknown[] }) => { marks.push([extendData, points]); } } as unknown as Chart;
  const bars = [60_000, 180_000].map(timestamp => ({ timestamp, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
  function Plot() { useMomentMark(useRef(chart), bars, "1m", "light"); return null; }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(async () => root.unmount()));
  const press = (request: number, timestampMs: number, side: "buy" | "sell") => act(async () => root.render(<ChartMoment value={{ position: "1", request, timestampMs, side }}><Plot /></ChartMoment>));
  await press(1, 60_500, "buy");
  assert.deepEqual(marks, [["Buy", [{ timestamp: 60_000 }]]]);
  await press(2, 239_999, "sell");
  assert.deepEqual(marks, [["Sell", [{ timestamp: 180_000 }]]]);
  await press(3, 130_000, "sell");
  assert.deepEqual(marks, [], "a minute without a candle");
  await act(async () => root.render(<Plot />));
  assert.deepEqual(marks, []);
});
