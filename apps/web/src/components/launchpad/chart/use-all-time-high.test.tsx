import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { CREATE_USDSUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartSnapshot } from "./chart-client";
import type { DrawnSeries } from "./chart-geometry.ts";
import { firstTradeRate, lifetimeHigh, useRaiseDollarHigh, useSharedAllTimeHigh, type LifetimeHigh } from "./use-all-time-high.ts";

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
  assert.deepEqual(high(pool("curve", [candle(1, "3", "1"), candle(2, "2", "4"), candle(3, "1", "4")])), { price: "3", usd: .008, firstUsd: .003 });
  assert.deepEqual(high(pool("curve", [candle(1, "3", null)])), { price: "3", usd: null, firstUsd: null });
  assert.deepEqual(high(pool("curve", [candle(1, "10", "1")]), pool("venue", [candle(1, "10", "3")])), { price: "10", usd: .02, firstUsd: .02 }, "the migration day is one bar, as on the chart");
  assert.equal(high(), null);
});

test("the first price is the chart's first open at that day's dollars, and a curve's is its launch price", () => {
  const days = [{ ...candle(1, "4", "2"), open: "3" }, candle(2, "9", "5")];
  const first = (source: string) => lifetimeHigh({ pools: [pool(source, days)] as unknown as ChartSnapshot["pools"] }, 4 * DAY, { opening: { timestampMs: DAY, price: "1" } })?.firstUsd;
  assert.equal(first("venue"), 3 * .002);
  assert.equal(first("curve"), 1 * .002);
});

test("the first price counts at the first trade's own quarter hour, not at its day's average", async () => {
  const pools = [pool("venue", [{ ...candle(1, "4", "4"), open: "3" }, candle(2, "9", "5")])] as unknown as ChartSnapshot["pools"];
  const asked: unknown[] = [];
  const quarters = (...candles: ReturnType<typeof candle>[]) => async (poolKey: string, request: unknown) => {
    asked.push([poolKey, request]);
    return { source: "venue", interval: "15m", candles } as unknown as Awaited<ReturnType<Parameters<typeof firstTradeRate>[1]>>;
  };
  const firstRate = await firstTradeRate(pools, quarters({ ...candle(1.8, "3", "2") }, candle(1.9, "4", "6")));
  assert.deepEqual(asked, [["venue:0x1", { interval: "15m", from: DAY, to: 2 * DAY, limit: 96 }]]);
  assert.equal(firstRate, .002);
  assert.equal(lifetimeHigh({ pools }, 4 * DAY, { firstRate })?.firstUsd, 3 * .002);
  const curve = [pool("curve", [{ ...candle(1, "4", "4"), open: "3" }])] as unknown as ChartSnapshot["pools"];
  assert.equal(lifetimeHigh({ pools: curve }, 4 * DAY, { firstRate, opening: { timestampMs: DAY, price: "1" } })?.firstUsd, .002, "a curve's launch price");
  assert.equal(await firstTradeRate(pools, async () => { throw new Error("down"); }), undefined, "the day's average stands in");
  assert.equal(await firstTradeRate(pools, quarters()), undefined);
  asked.length = 0;
  assert.equal(await firstTradeRate([pool("venue", [candle(1, "3", null)])] as unknown as ChartSnapshot["pools"], quarters()), undefined);
  assert.deepEqual(asked, [], "a day without dollars has nothing nearer to read");
});

test("a coin paired with a dollar coin has its dollars when its trades came without them", () => {
  const paired = (quoteType: string, ...volumes: (string | null)[]) => lifetimeHigh({ pools: [pool("venue",
    volumes.map((volume, day) => candle(day + 1, `${volumes.length - day}`, volume)))] as unknown as ChartSnapshot["pools"] }, 4 * DAY, { quoteType });
  for (const dollar of [CREATE_USDSUI_QUOTE_TYPE, USDC_COIN_TYPE]) {
    assert.deepEqual(paired(dollar, null, null), { price: "2", usd: 2e-6, firstUsd: 2e-6, par: 1e-6 });
    assert.equal(paired(dollar, null, "0.002")?.firstUsd, 4e-6, "a dollar price any trade did record leads");
  }
  assert.deepEqual(paired("0x2::sui::SUI", null, null), { price: "2", usd: null, firstUsd: null }, "another coin's dollars of the time are not known");
});

test("a new dollar high in the chart's candles stays after its candle leaves the range", async () => {
  const { window } = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  function Chart({ drawn, stale }: Readonly<{ drawn: readonly DrawnSeries[]; stale?: number }>) {
    const { data } = useQuery<LifetimeHigh>({ queryKey: key, queryFn: skipToken });
    useRaiseDollarHigh("0x1::a::A", drawn, stale ?? data?.usd ?? null);
    return null;
  }
  const root = createRoot(window.document.getElementById("root")!);
  const after = (...candles: ReturnType<typeof candle>[]) => draw("1m", undefined, candles);
  const draw = async (interval: string, carriedClose: DrawnSeries["carriedClose"], candles: ReturnType<typeof candle>[], stale?: number) => {
    const drawn = [{ source: "venue", carriedClose, page: { source: "venue", interval, candles } }] as unknown as DrawnSeries[];
    await act(async () => root.render(<QueryClientProvider client={client}><Chart drawn={drawn} stale={stale} /></QueryClientProvider>));
    return client.getQueryData(key);
  };
  assert.equal(await after(candle(1, "6", "2")), undefined, "the candles are on screen before the lifetime read answers");
  await act(async () => { client.setQueryData(key, { price: "10", usd: .01 }); });
  await waitFor(() => client.getQueryData<LifetimeHigh>(key)?.usd === 6 * .002, "the candles raise the high that arrived after them");
  assert.deepEqual(await after(candle(1, "9", "1")), { price: "10", usd: 6 * .002 }, "nothing higher");
  assert.deepEqual(await after(candle(1, "9", "1"), candle(2, "8", "2")), { price: "10", usd: .016 }, "a dollar high under the high in the quote coin");
  assert.deepEqual(await after(candle(3, "7", "1")), { price: "10", usd: .016 }, "its candle left the range");
  assert.deepEqual(await after(candle(4, "20", null)), { price: "10", usd: .016 }, "no dollar price in the range");
  client.setQueryData(key, { price: "10", usd: .016, par: .002 });
  assert.deepEqual(await after(candle(4, "9", null)), { price: "10", usd: 9 * .002, par: .002 }, "a history counted at par raises at par");
  assert.deepEqual(await after(candle(4, "9", "2")), { price: "10", usd: 9 * .002 }, "a recorded price, even an equal one, ends the count at par");
  assert.deepEqual(await after(candle(4, "20", null)), { price: "10", usd: 9 * .002 });
  client.setQueryData(key, { price: "10", usd: .016 });
  const fell = { ...candle(5, "9", "3"), low: "6", close: "6" };
  assert.deepEqual(await draw("1s", { timestampMs: fell.bucketStart, price: "9" }, [fell]), { price: "10", usd: 6 * .003 }, "Live opened at a close carried in from before");
  assert.deepEqual(await draw("1s", undefined, [fell]), { price: "10", usd: 9 * .003 }, "Live's whole tape opens at a trade");
  assert.deepEqual(await draw("1m", undefined, [candle(6, "8", "2")], .01), { price: "10", usd: 9 * .003 }, "a higher one was saved after this chart rendered");
  await act(async () => root.unmount());
});
