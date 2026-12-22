import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChartSnapshot } from "./chart-client";
import { ChartTradeContext, useCandleTrade } from "./chart-trade-context.ts";
import { lifetimeHigh, useRaiseDollarHigh, useSharedAllTimeHigh } from "./use-all-time-high.ts";

function Shown() {
  const high = useSharedAllTimeHigh("0x1::a::A");
  return <>{high === undefined ? "waiting" : high ?? "none"}</>;
}

const key = ["coin-all-time-high", "0x1::a::A"];
const shown = (client: QueryClient) => renderToStaticMarkup(<QueryClientProvider client={client}><Shown /></QueryClientProvider>);

test("the header waits for the chart's high, and gives up its place when that read fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  assert.equal(shown(client), "waiting");
  await client.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error("down")) }).catch(() => null);
  assert.equal(shown(client), "none");
  client.setQueryData(key, { price: "0.5", usd: null });
  assert.equal(shown(client), "0.5");
});

const DAY = 86_400_000;
const candle = (day: number, high: string, volumeUsd: string | null) =>
  ({ bucketStart: day * DAY, open: high, high, low: high, close: high, volumeQuote: 1_000n, volumeUsd, trades: 1 });
const pool = (source: string, candles: ReturnType<typeof candle>[]) => [`${source}:0x1`, { section: { state: "available" }, page: { source, interval: "1d", candles } }];
const high = (...pools: ReturnType<typeof pool>[]) => lifetimeHigh({ pools: pools as unknown as ChartSnapshot["pools"] }, 4 * DAY);

test("the dollar high is the best day in dollars, which can differ from the best day in the quote coin", () => {
  assert.deepEqual(high(pool("curve", [candle(1, "3", "1"), candle(2, "2", "4"), candle(3, "1", "4")])), { price: "3", usd: .008 });
  assert.deepEqual(high(pool("curve", [candle(1, "3", null)])), { price: "3", usd: null });
  assert.deepEqual(high(pool("curve", [candle(1, "10", "1")]), pool("venue", [candle(1, "10", "3")])), { price: "10", usd: .02 }, "the migration day is one bar, as on the chart");
  assert.equal(high(), null);
});

test("a live trade raises the dollar high at the rate it arrived with, and a tick of the quote coin or a remount never does", async () => {
  const { window } = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  client.setQueryData(key, { price: "10", usd: 10 });
  const poolKey = "blast_curve:0x1";
  /** The page's newest trade, as the chart hears it: one from before it opened is history. */
  function Chart({ rate }: Readonly<{ rate: number }>) {
    useRaiseDollarHigh("0x1::a::A", useCandleTrade(), rate);
    return null;
  }
  const mount = () => createRoot(window.document.getElementById("root")!);
  let root = mount();
  const after = async (cursor: string, price: string, rate: number) => {
    const trade = { cursor, timestampMs: 1, side: "buy" as const, price, quoteAmount: 1n, memeAmount: 1n };
    await act(async () => root.render(<QueryClientProvider client={client}>
      <ChartTradeContext value={{ poolKey, trade, receivedAt: 1, decimals: 9, symbol: "A" }}><Chart rate={rate} /></ChartTradeContext>
    </QueryClientProvider>));
    return client.getQueryData(key);
  };
  assert.deepEqual(await after("a", "9.5", 1.2), { price: "10", usd: 10 }, "the trade the page opened on is history");
  assert.deepEqual(await after("b", "9.5", 1.2), { price: "10", usd: 9.5 * 1.2 }, "a dollar high under the high in the quote coin");
  assert.deepEqual(await after("b", "9.5", 1.5), { price: "10", usd: 9.5 * 1.2 }, "the quote coin ticked");
  await act(async () => root.unmount());
  root = mount();
  assert.deepEqual(await after("b", "9.5", 1.5), { price: "10", usd: 9.5 * 1.2 }, "the chart opened again on the same trade");
  assert.deepEqual(await after("c", "9", 1), { price: "10", usd: 9.5 * 1.2 }, "a lower trade");
  await act(async () => root.unmount());
});
