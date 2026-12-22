import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChartSnapshot } from "./chart-client";
import { lifetimeHigh, raisedHigh, useSharedAllTimeHigh } from "./use-all-time-high.ts";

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
  client.setQueryData(key, { price: "0.5", history: [] });
  assert.equal(shown(client), "0.5");
});

test("a lifetime high keeps the daily candles it is from, and a live price raises the newest day", () => {
  const DAY = 86_400_000;
  const candle = (day: number, high: string) =>
    ({ bucketStart: day * DAY, open: high, high, low: high, close: high, volumeQuote: 1_000n, volumeUsd: "1", trades: 1 });
  const pools = (candles: ReturnType<typeof candle>[]) => [["blast_curve:0x1", { section: { state: "available" }, page: { source: "curve", interval: "1d", candles } }]] as unknown as ChartSnapshot["pools"];
  const known = lifetimeHigh({ pools: pools([candle(1, "3"), candle(2, "2")]) }, 4 * DAY)!;
  const highs = (high: typeof known) => [high.price, ...high.history.flatMap(({ page }) => page.candles.map((day) => day.high))];
  assert.deepEqual(highs(known), ["3", "3", "2"]);
  assert.equal(raisedHigh(known, "2"), known, "the day already reached it");
  // Under the high in the quote coin, it can still be the high in dollars.
  assert.deepEqual(highs(raisedHigh(known, "2.5")), ["3", "3", "2.5"]);
  assert.deepEqual(highs(raisedHigh(known, "4")), ["4", "3", "4"]);
  assert.deepEqual(highs(known), ["3", "3", "2"], "the known high is left as it was");
  assert.equal(lifetimeHigh({ pools: [] }, 4 * DAY), null);
});
