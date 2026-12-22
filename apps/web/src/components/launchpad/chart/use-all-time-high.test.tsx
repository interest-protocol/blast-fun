import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChartSnapshot } from "./chart-client";
import { lifetimeHigh, useRaiseAllTimeHigh, useSharedAllTimeHigh } from "./use-all-time-high.ts";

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

test("a live trade raises the high in either unit, and a tick of the quote coin raises neither", async () => {
  const { window } = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  client.setQueryData(key, { price: "10", usd: 10 });
  function Header({ price, trade, rate }: Readonly<{ price: string; trade: string | null; rate: number }>) {
    useRaiseAllTimeHigh("0x1::a::A", price, trade, rate);
    return null;
  }
  const root = createRoot(window.document.getElementById("root")!);
  const after = async (price: string, trade: string | null, rate: number) => {
    await act(async () => root.render(<QueryClientProvider client={client}><Header price={price} trade={trade} rate={rate} /></QueryClientProvider>));
    return client.getQueryData(key);
  };
  assert.deepEqual(await after("9.5", null, 1.2), { price: "10", usd: 10 }, "the price the page opened on is no trade now");
  assert.deepEqual(await after("9.5", "a", 1.2), { price: "10", usd: 9.5 * 1.2 }, "a dollar high under the quote high");
  assert.deepEqual(await after("9.5", "a", 1.5), { price: "10", usd: 9.5 * 1.2 }, "the quote coin ticked");
  assert.deepEqual(await after("11", "b", 1), { price: "11", usd: 9.5 * 1.2 }, "a quote high under the dollar high");
  await act(async () => root.unmount());
});
