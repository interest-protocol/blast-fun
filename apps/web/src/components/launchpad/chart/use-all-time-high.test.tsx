import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChartSnapshot } from "./chart-client";
import { lifetimeHigh, useSharedAllTimeHigh } from "./use-all-time-high.ts";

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

test("the dollar high is the best day in dollars, which can differ from the best day in the quote coin", () => {
  const DAY = 86_400_000;
  const candle = (day: number, high: string, volumeUsd: string | null) =>
    ({ bucketStart: day * DAY, open: high, high, low: high, close: high, volumeQuote: 1_000n, volumeUsd, trades: 1 });
  const pools = (candles: ReturnType<typeof candle>[]) => [["blast_curve:0x1", { section: { state: "available" }, page: { interval: "1d", candles } }]] as unknown as ChartSnapshot["pools"];
  assert.deepEqual(lifetimeHigh({ pools: pools([candle(1, "3", "1"), candle(2, "2", "4"), candle(3, "1", "4")]) }, 4 * DAY), { price: "3", usd: .008 });
  assert.deepEqual(lifetimeHigh({ pools: pools([candle(1, "3", null)]) }, 4 * DAY), { price: "3", usd: null });
  assert.equal(lifetimeHigh({ pools: [] }, 4 * DAY), null);
});
