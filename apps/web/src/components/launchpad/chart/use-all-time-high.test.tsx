import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { useEffect, type ReactNode } from "react";
import { environmentManager, isServer, QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartPoolRead, ChartSnapshot } from "./chart-client";
import type { DrawnSeries } from "./chart-geometry.ts";
import type { CandleTrade } from "#web/components/charts/candle-trade.ts";
import { makeQueryClient } from "#web/lib/query/client.ts";
import { atFirstTrade, lifetimeHigh, peakUsd, useAllTimeHigh, usePoolAllTimeHigh, useRaiseAllTimeHigh, useRaiseDollarHigh, useRaiseHighByTrade, useSharedLifetimeUsd, type LifetimeHigh } from "./use-all-time-high.ts";

function Shown() {
  const high = useSharedLifetimeUsd("0x1::a::A", "usd");
  return <>{high === undefined ? "waiting" : high ?? "none"}</>;
}

const key = ["coin-all-time-high", "0x1::a::A"];
const shown = (client: QueryClient) => renderToStaticMarkup(<QueryClientProvider client={client}><Shown /></QueryClientProvider>);

test("the header waits for the chart's high, and gives up its place when that read fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  assert.equal(shown(client), "waiting");
  await client.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error("down")) }).catch(() => null);
  assert.equal(shown(client), "none");
  client.setQueryData(key, { price: "3", usd: .5 });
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

test("a pool that is refused, or whose history names another migration, is a coin without a high; only an outage is asked again", () => {
  const without = (reason: string) => lifetimeHigh({ pools: [["curve:0x1", { section: { state: "unavailable", reason }, page: null }]] }, 4 * DAY);
  for (const answer of ["refused:invalid_parameter", "migration-history-mismatch"]) assert.equal(without(answer), null);
  for (const outage of ["unreachable", "not_ready", "refused:not_found"]) assert.throws(() => without(outage), outage);
});

test("the first price is the chart's first open at that day's dollars, and a curve's is its launch price", () => {
  const days = [{ ...candle(1, "4", "2"), open: "3" }, candle(2, "9", "5")];
  const first = (source: string) => lifetimeHigh({ pools: [pool(source, days)] as unknown as ChartSnapshot["pools"] }, 4 * DAY, { opening: { timestampMs: DAY, price: "1" } })?.firstUsd;
  assert.equal(first("venue"), 3 * .002);
  assert.equal(first("curve"), 1 * .002);
});

test("the first price counts at the first trade's own quarter hour, not at its day's average", async () => {
  type Pools = ChartSnapshot["pools"];
  const asked: unknown[] = [];
  const quarter = (at: number, volumeUsd: string | null, trades = 1) => ({ ...candle(1 + at / 96, "3", volumeUsd), trades });
  const first = async (pools: ReturnType<typeof pool>[], quarters: ReturnType<typeof candle>[] | Error, source: Parameters<typeof lifetimeHigh>[2] = {}) => {
    const read = { pools: pools as unknown as Pools };
    return (await atFirstTrade(lifetimeHigh(read, 4 * DAY, source), read.pools, async (poolKey, request) => {
      asked.push([poolKey, request]);
      if (quarters instanceof Error) throw quarters;
      return { source: "venue", interval: "15m", candles: quarters } as unknown as Awaited<ReturnType<Parameters<typeof atFirstTrade>[2]>>;
    }))?.firstUsd?.toPrecision(6);
  };
  const usd = (value: number) => value.toPrecision(6);
  const day = [{ ...candle(1, "4", "4"), open: "3" }, candle(2, "9", "5")];
  assert.equal(await first([pool("venue", day)], [quarter(80, "2"), quarter(81, "6")]), usd(3 * .002));
  assert.deepEqual(asked, [["venue:0x1", { interval: "15m", from: DAY, to: 2 * DAY, limit: 96 }]]);
  assert.equal(await first([pool("curve", day)], [quarter(80, "2")], { opening: { timestampMs: DAY, price: "1" } }), usd(.002), "a curve's launch price");
  assert.equal(await first([pool("venue", day)], [quarter(80, "2", 2), quarter(81, "4")]), usd(3 * .004), "a quarter that missed some dollars");
  assert.equal(await first([pool("venue", day)], [quarter(80, "2", 2)]), usd(3 * .004), "the same, with no quarter after it");
  const flat = { pools: [pool("venue", [candle(1, "3", "4")])] as unknown as Pools };
  const opened = await atFirstTrade(lifetimeHigh(flat, 4 * DAY), flat.pools, async () => ({ source: "venue", interval: "15m", candles: [quarter(80, "5")] }) as never);
  assert.equal(opened?.usd, opened?.firstUsd, "the high is never under the first price");
  assert.equal(opened?.firstUsd?.toPrecision(6), usd(3 * .005));
  assert.equal(opened?.usdAt, quarter(80, "5").bucketStart, "and then it was reached at that trade");
  assert.equal(await first([pool("venue", day)], new Error("down")), usd(3 * .004), "the day's average stands in");
  assert.equal(await first([pool("venue", day)], []), usd(3 * .004));
  asked.length = 0;
  assert.equal(await first([pool("venue", [candle(1, "3", null)])], []), undefined);
  await assert.rejects(first([pool("curve", day), ["venue:0x2", { section: { state: "unavailable" }, page: null }] as unknown as ReturnType<typeof pool>], []), "one pool of two proves nothing");
  assert.deepEqual(asked, [], "nothing is read for a history without dollars, or one cut short");
});

test("the dollar high comes from the hours of the best days, not from a day's average rate", async () => {
  const asked: number[] = [];
  const pools = [pool("venue", [candle(1, "4", "2"), candle(2, "10", "2"), candle(3, "9.5", "2")])] as unknown as ChartSnapshot["pools"];
  // The quote coin was worth half of its day's average when the coin peaked on day 2.
  const hours: Record<number, ReturnType<typeof candle>[]> = { 2: [candle(2, "10", "1"), candle(2.5, "6", "2")], 3: [candle(3, "9.5", "1.5")] };
  const peak = (answered: readonly number[], quoteType?: string) => {
    asked.length = 0;
    return peakUsd(lifetimeHigh({ pools }, 4 * DAY), pools, async (_, { interval, from }) => {
      const day = from! / DAY;
      asked.push(day);
      return (answered.includes(day) ? { source: "venue", interval, candles: hours[day] } : null) as never;
    }, quoteType);
  };
  hours[3]!.unshift(candle(2.9, "1", "1"));
  assert.deepEqual(await peak([2, 3]), { usd: 9.5 * .0015, at: 3 * DAY }, "the hour of the day that was second by its average");
  assert.deepEqual(asked, [2, 3], "a day far under the best is not read");
  assert.deepEqual(await peak([2]), { usd: 9.5 * .002 }, "a day that does not answer keeps its average, and no hour");
  assert.equal(await peak([2, 3], USDC_COIN_TYPE), null);
  assert.deepEqual(asked, [], "a dollar coin's days already say it");
});

test("the hours are read down to the first day that cannot beat them, at most eight days", async () => {
  const asked: number[] = [];
  const peak = async (count: number, share: number) => {
    asked.length = 0;
    // Each day a little under the one before by its average, and each really traded at `share` of it.
    const highs = Array.from({ length: count }, (_, index) => 10 - index * .1);
    const pools = [pool("venue", highs.map((price, index) => candle(index + 1, String(price), "2")))] as unknown as ChartSnapshot["pools"];
    const reached = await peakUsd(lifetimeHigh({ pools }, (count + 1) * DAY), pools, async (_, { interval, from }) => {
      const day = from! / DAY;
      asked.push(day);
      return { source: "venue", interval, candles: [candle(day, String(highs[day - 1]), String(2 * share))] } as never;
    });
    return reached?.usd.toFixed(5);
  };
  assert.equal(await peak(6, .975), "0.01950");
  assert.deepEqual(asked, [1, 2, 3], "9.7 at its average is under the 9.75 the first day proved");
  assert.equal(await peak(6, .965), "0.01930");
  assert.deepEqual(asked, [1, 2, 3, 4], "the fourth day could have beaten 9.65");
  await peak(12, .5);
  assert.deepEqual(asked, [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("a coin paired with a dollar coin has its dollars when its trades came without them", () => {
  const paired = (quoteType: string, ...volumes: (string | null)[]) => lifetimeHigh({ pools: [pool("venue",
    volumes.map((volume, day) => candle(day + 1, `${volumes.length - day}`, volume)))] as unknown as ChartSnapshot["pools"] }, 4 * DAY, { quoteType });
  for (const dollar of [listedType("BUCK"), USDC_COIN_TYPE]) {
    assert.deepEqual(paired(dollar, null, null), { price: "2", usd: 2e-6, firstUsd: 2e-6, par: 1e-6 });
    assert.equal(paired(dollar, null, "0.002")?.firstUsd, 4e-6, "a dollar price any trade did record leads");
  }
  assert.deepEqual(paired("0x2::sui::SUI", null, null), { price: "2", usd: null, firstUsd: null }, "another coin's dollars of the time are not known");
});

const sample = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-curve.json", import.meta.url), "utf8"));

for (const { title, status = 503, code = "not_ready", failures, soon, later = soon, reads } of [
  { title: "a history that failed once is asked again at once", failures: 1, soon: [undefined, 8], reads: [2, 2] },
  { title: "a history that stays out is asked again until it answers, never kept as no high", failures: 4, soon: [undefined, null], later: [undefined, null, 8], reads: [2] },
  { title: "a refused pool is asked once", status: 400, code: "invalid_parameter", failures: Infinity, soon: [undefined, null], reads: [1, 1] },
  { title: "a pool not known yet is asked again until it is", status: 404, code: "not_found", failures: 2, soon: [undefined, 8], reads: [3, 3] },
  { title: "a pool that stays unknown is asked four times at most", status: 404, code: "not_found", failures: Infinity, soon: [undefined], later: [undefined, null], reads: [3, 4] },
]) test(title, async (t) => {
  t.mock.method(Math, "random", () => 0);
  const client = makeQueryClient();
  const { act, render, unmount } = await mount(client);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  // The library was loaded before this file's window, so it takes the page for a server, which asks nothing again.
  environmentManager.setIsServer(() => false);
  t.after(() => environmentManager.setIsServer(() => isServer));
  const provenance = { ...sample.provenance, lag_ms: 0 };
  let asked = 0;
  const answer = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const interval = url.searchParams.get("interval");
    if (interval === "1d" && ++asked <= failures) return Response.json({ error: { code, message: "no" } }, { status });
    // One quote coin of volume at $2, in atoms: the high in dollars is twice its price.
    const day = sample.candles[0].bucket_start - sample.candles[0].bucket_start % DAY;
    const candles = [{ ...sample.candles[0], bucket_start: day, interval, high: "4", close: "4", volume_quote: "1", volume_usd: "2" }];
    return Response.json(url.pathname.endsWith("/status") ? { provenance } : { ...sample, provenance, interval, migration: null, candles });
  };
  const dependencies = { origin: "https://market.test", fetch: answer as typeof fetch, now: Date.now, timeoutMs: 3_000, statusCacheMs: 0, expected: null };
  const source = { curvePoolKey: sample.migration.curve_pool_key, venuePoolKey: null, migration: null, expected: null, memeDecimals: 9, quoteDecimals: 9, quoteSymbol: "SUI", symbol: "TEST" };
  const said: unknown[] = [];
  function Chart() {
    useAllTimeHigh("0x1::a::A", source, dependencies, true);
    return null;
  }
  // The header renders again on every trade, between the chart's read and its next try.
  function Header() {
    const high = useSharedLifetimeUsd("0x1::a::A", "usd");
    useEffect(() => { said.push(high); }, [high]);
    return null;
  }
  const after = async (seconds: number) => {
    for (let trade = 0; trade < seconds * 2; trade++) {
      await render(<><Chart /><Header /></>);
      await act(async () => {
        t.mock.timers.tick(500);
        for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate);
      });
    }
  };
  await after(3);
  assert.deepEqual(said, soon);
  assert.equal(asked, reads[0], "the tries at once, then a pause");
  await after(60);
  assert.deepEqual(said, later, "the header does not flicker while it is asked again");
  // How often an outage is asked again is `recheckFailed`, with its own test.
  if (reads.length > 1) assert.equal(asked, reads[1]);
  await unmount();
});

async function mount(client: QueryClient) {
  const { window } = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(window.document.getElementById("root")!);
  return {
    act,
    render: (page: ReactNode) => act(async () => root.render(<QueryClientProvider client={client}>{page}</QueryClientProvider>)),
    unmount: () => act(async () => root.unmount()),
  };
}

function visibleHigh(client: QueryClient) {
  const high = client.getQueryData<LifetimeHigh>(key);
  if (!high) return undefined;
  const visible = { ...high };
  delete visible.observed;
  return visible;
}

test("a trade above the high counts at the quote coin's price now, and the price the page opened with does not", async (t) => {
  t.mock.method(Date, "now", () => 5);
  const client = new QueryClient();
  const { render, unmount } = await mount(client);
  function Header({ price, quoteUsd }: Readonly<{ price: string; quoteUsd: number | null }>) {
    useRaiseAllTimeHigh("0x1::a::A", price, quoteUsd);
    return null;
  }
  const at = async (price: string, quoteUsd: number | null) => {
    await render(<Header price={price} quoteUsd={quoteUsd} />);
    return visibleHigh(client);
  };
  client.setQueryData(key, { price: "10", usd: .01 });
  assert.deepEqual(await at("12", .002), { price: "12", usd: .01 }, "its last trade can be hours old");
  assert.deepEqual(await at("12", .003), { price: "12", usd: .01 }, "a tick of the quote coin is no trade");
  assert.deepEqual(await at("11", .003), { price: "12", usd: 11 * .003, usdAt: 5 });
  assert.deepEqual(await at("13", null), { price: "13", usd: 11 * .003, usdAt: 5 }, "no rate");
  await unmount();
});

for (const source of ["chart", "header"] as const) test(`the ${source} keeps an early spike through a fall before history arrives`, async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  function Chart({ price, at }: Readonly<{ price: string; at: number }>) {
    const { data } = useQuery<LifetimeHigh>({ queryKey: key, queryFn: skipToken });
    const trade = { poolKey: "cetus:0x1", receivedAt: at, trade: { cursor: String(at), price, timestampMs: at } } as unknown as CandleTrade;
    useRaiseHighByTrade(source === "chart" ? "0x1::a::A" : null, trade, "1", 0, !!data);
    useRaiseAllTimeHigh(source === "header" ? "0x1::a::A" : null, price, 1);
    return null;
  }
  try {
    await render(<Chart price="2" at={1} />);
    await render(<Chart price="3" at={2} />);
    await render(<Chart price="2" at={3} />);
    assert.equal(client.getQueryData(key), undefined);
    await act(async () => { client.setQueryData(key, { price: "2", usd: 2 }); });
    await waitFor(() => client.getQueryData<LifetimeHigh>(key)?.usd === 3, "the peak before history arrived");
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.price, "3");
  } finally { await unmount(); client.clear(); }
});

test("each live trade raises the high at the quote coin's price of its arrival, and the fall after it does not lower it", async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  function Chart({ trade, quoteUsd }: Readonly<{ trade: CandleTrade | null; quoteUsd: string | null }>) {
    const { data } = useQuery<LifetimeHigh>({ queryKey: key, queryFn: skipToken });
    useRaiseHighByTrade("0x1::a::A", trade, quoteUsd, 3, data !== undefined);
    return null;
  }
  const trade = (cursor: string, price: string | null) => ({ poolKey: "cetus:0x1", receivedAt: 1, trade: { cursor, price, timestampMs: Number(cursor) } }) as unknown as CandleTrade;
  const at = async (sent: CandleTrade | null, quoteUsd: string | null) => {
    await render(<Chart trade={sent} quoteUsd={quoteUsd} />);
    return visibleHigh(client);
  };
  const reached = (price: string, usd: number, usdAt: number) => ({ price, usd, usdAt });
  assert.equal(await at(trade("1", "11"), "1"), undefined, "a trade before the lifetime read answers");
  await act(async () => { client.setQueryData(key, { price: "10", usd: .01 }); });
  await waitFor(() => client.getQueryData<LifetimeHigh>(key)?.usd === 11 * .001, "it is held against the high that arrived after it");
  assert.deepEqual(await at(trade("2", "20"), "2"), reached("20", 20 * .002, 2), "the spike");
  assert.deepEqual(await at(trade("3", "9"), "2"), reached("20", 20 * .002, 2), "the fall");
  assert.deepEqual(await at(trade("3", "9"), "5"), reached("20", 20 * .002, 2), "a tick of the quote coin is no trade");
  assert.deepEqual(await at(trade("4", "19"), "3"), reached("20", 19 * .003, 4), "a dollar high under the high in the quote coin");
  assert.deepEqual(await at(trade("5", "30"), null), reached("30", 19 * .003, 4), "no rate");
  assert.deepEqual(await at(trade("6", null), "9"), reached("30", 19 * .003, 4), "no price");
  await act(async () => { client.setQueryData(key, { price: "30", usd: .03, par: .001 }); });
  await at(trade("7", "100"), "0.98");
  assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 100 * (.98 / 1000), "a live USDC rate overrides historical parity");
  await unmount();
});

// This fails if a trade that lands before the quote coin's rate returns sets a dollar high at the old rate, which stays.
test("a trade at an old rate raises no dollar high", async () => {
  const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
  const client = new QueryClient();
  const { render, unmount } = await mount(client);
  function Page({ price, trade }: Readonly<{ price: string; trade: CandleTrade | null }>) {
    useRaiseAllTimeHigh("0x1::a::A", price, .003);
    useRaiseHighByTrade("0x1::a::A", trade, "3", 3, true);
    return null;
  }
  const at = async (price: string, late: boolean) => {
    const trade = { poolKey: "cetus:0x1", receivedAt: 1, trade: { cursor: price, price, timestampMs: Number(price) } } as unknown as CandleTrade;
    await render(<CurrencyContext value={{ late } as never}><Page price={price} trade={trade} /></CurrencyContext>);
    return visibleHigh(client);
  };
  client.setQueryData(key, { price: "10", usd: .01 });
  await at("9", true);
  assert.deepEqual(await at("12", true), { price: "12", usd: .01 });
  assert.equal((await at("11", false))?.usd, 11 * .003);
  await unmount();
});

// This fails if the history read on a return, whose last trade can be hours old, counts as a trade at the quote coin's price now.
test("the first price after one kept from before the tab was away raises no dollar high", async (t) => {
  t.mock.method(Date, "now", () => 5);
  const { priceInView } = await import("./chart-live-price.ts");
  const client = new QueryClient();
  const { render, unmount } = await mount(client);
  function Header({ price, behindFence }: Readonly<{ price: string; behindFence?: true }>) {
    useRaiseAllTimeHigh("0x1::a::A", priceInView({ price, behindFence } as never), .003);
    return null;
  }
  const at = async (price: string, behindFence?: true) => {
    await render(<Header price={price} behindFence={behindFence} />);
    return visibleHigh(client);
  };
  client.setQueryData(key, { price: "10", usd: .01 });
  await at("9");
  await at("9", true);
  await at("9.5", true);
  assert.deepEqual(await at("12"), { price: "12", usd: .01 });
  assert.deepEqual(await at("11"), { price: "12", usd: 11 * .003, usdAt: 5 }, "a trade in view counts");
  await unmount();
});

test("a visit keeps the highs it saw before the one now: the first read's, and the last of each hour that raised it", async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  const HOUR = 3_600_000;
  let read = 7;
  function Chart({ trade }: Readonly<{ trade: CandleTrade | null }>) {
    const lifetime = usePoolAllTimeHigh("0x1::a::A", "cetus:0x1", undefined, true, {
      chart: async () => ({ ...pool("venue", [candle(1, String(read), "1000")])[1] as unknown as ChartPoolRead, readAt: 9 * DAY }),
      candles: async () => null,
    });
    useRaiseHighByTrade("0x1::a::A", trade, "1", 0, lifetime !== null);
    return null;
  }
  const seen = async (price: string | null, at = 0) => {
    await render(<Chart trade={price ? { poolKey: "cetus:0x1", receivedAt: 1, trade: { cursor: String(at), price, timestampMs: at } } as unknown as CandleTrade : null} />);
    await waitFor(() => client.getQueryData(key) !== undefined, "the read");
    const { usd, usdAt, before } = client.getQueryData<LifetimeHigh>(key)!;
    return [...before ?? [], { usd, at: usdAt }].map((peak) => [peak.usd, peak.at === undefined ? null : peak.at / HOUR]);
  };
  const first = [7, null];
  assert.deepEqual(await seen(null), [first]);
  assert.deepEqual(await seen("8", 216 * HOUR), [first, [8, 216]]);
  assert.deepEqual(await seen("9", 216.5 * HOUR), [first, [9, 216.5]], "the same hour");
  assert.deepEqual(await seen("8", 217 * HOUR), [first, [9, 216.5]], "no higher");
  assert.deepEqual(await seen("10", 218 * HOUR), [first, [9, 216.5], [10, 218]]);
  read = 7;
  await act(async () => { await client.refetchQueries({ queryKey: key }); });
  assert.deepEqual(await seen(null), [first, [9, 216.5], [10, 218]], "a slow refresh cannot undo a live trade");
  assert.equal(client.getQueryData<LifetimeHigh>(key)?.price, "10");
  read = 12;
  await act(async () => { await client.refetchQueries({ queryKey: key }); });
  assert.deepEqual(await seen(null), [first, [9, 216.5], [10, 218], [12, null]], "read again");
  await unmount();
});

test("a better hourly read replaces a preliminary daily estimate without discarding live trades", async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  let answered = false;
  function Chart() {
    usePoolAllTimeHigh("0x1::a::A", "cetus:0x1", undefined, true, {
      chart: async () => ({ ...pool("venue", [candle(1, "1", "1"), candle(3, "9.5", "2")])[1] as unknown as ChartPoolRead, readAt: 9 * DAY }),
      candles: async request => answered && request.interval === "1h"
        ? { source: "venue", interval: "1h", candles: [candle(2.9, "1", "1"), candle(3, "9.5", "1.5")] } as never : null,
    });
    return null;
  }
  try {
    await render(<Chart />);
    await waitFor(() => client.getQueryData(key) !== undefined, "daily high");
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 9.5 * .002);
    answered = true;
    await act(async () => { await client.refetchQueries({ queryKey: key }); });
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 9.5 * .0015);
  } finally { await unmount(); client.clear(); }
});

test("a confirmed close prices only itself when a 1s candle also has an unpriced wick", async () => {
  const client = new QueryClient();
  const { render, unmount } = await mount(client);
  const lastTrade = { quoteAmount: 100n, volumeUsd: "98" };
  const mixed = { ...candle(2, "200", null), open: "120", low: "100", close: "100", trades: 2, lastTrade };
  const drawn = [{ source: "venue", page: { source: "venue", interval: "1s", candles: [mixed] } }] as unknown as DrawnSeries[];
  function Chart() {
    useRaiseDollarHigh("0x1::a::A", drawn, 15, true);
    return null;
  }
  try {
    for (const par of [undefined, 1]) {
      client.setQueryData(key, { price: "15", usd: 15, par });
      await render(<Chart key={String(par)} />);
      assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 98);
    }
  } finally { await unmount(); client.clear(); }
});

test("a new listed wick does not restore an older broad candle’s corrected dollar estimate", async () => {
  const client = new QueryClient();
  const { render, unmount } = await mount(client);
  const candles = [candle(1, "10", "2000"), candle(2, "11", "1300")].map(bar => ({ ...bar, open: "2", low: "2", close: "2" }));
  const drawn = [{ source: "venue", page: { source: "venue", interval: "4h", candles } }] as unknown as DrawnSeries[];
  function Chart() {
    useRaiseDollarHigh("0x1::a::A", drawn, 15, true);
    return null;
  }
  try {
    client.setQueryData(key, { price: "10", usd: 15 });
    await render(<Chart />);
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 15);
  } finally { await unmount(); client.clear(); }
});

test("a listed pool keeps a new 4h wick and does not reprice a confirmed trade at par after reversal", async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  function Chart({ minute }: Readonly<{ minute: boolean }>) {
    const { data } = useQuery<LifetimeHigh>({ queryKey: key, queryFn: skipToken });
    const trade = { trade: { price: "100", cursor: "1", timestampMs: 2 * DAY } } as unknown as CandleTrade;
    useRaiseHighByTrade("0x1::a::A", minute ? trade : null, "0.98", 0, !!data);
    const wick = { ...candle(minute ? 2 : 1, minute ? "100" : "3", null), open: "2", low: "2", close: "2", trades: 2 };
    const drawn = [{ source: "venue", page: { source: "venue", interval: minute ? "1m" : "4h", candles: minute ? [candle(1, "2", "1000"), wick] : [wick] } }] as unknown as DrawnSeries[];
    useRaiseDollarHigh("0x1::a::A", drawn, data?.usd ?? null, true);
    return null;
  }
  try {
    await act(async () => { client.setQueryData(key, { price: "2", usd: 2, par: 1 }); });
    await render(<Chart minute={false} />);
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 3);
    await render(<Chart minute />);
    assert.equal(client.getQueryData<LifetimeHigh>(key)?.usd, 98);
  } finally { await unmount(); client.clear(); }
});

test("a new dollar high in the chart's candles stays after its candle leaves the range", async () => {
  const client = new QueryClient();
  const { act, render, unmount } = await mount(client);
  function Chart({ drawn, stale }: Readonly<{ drawn: readonly DrawnSeries[]; stale?: number }>) {
    const { data } = useQuery<LifetimeHigh>({ queryKey: key, queryFn: skipToken });
    useRaiseDollarHigh("0x1::a::A", drawn, stale ?? data?.usd ?? null);
    return null;
  }
  const after = (...candles: ReturnType<typeof candle>[]) => draw("1m", undefined, candles);
  const draw = async (interval: string, carriedClose: DrawnSeries["carriedClose"], candles: ReturnType<typeof candle>[], stale?: number) => {
    const drawn = [{ source: "venue", carriedClose, page: { source: "venue", interval, candles } }] as unknown as DrawnSeries[];
    await render(<Chart drawn={drawn} stale={stale} />);
    return client.getQueryData(key);
  };
  assert.equal(await after(candle(1, "6", "2")), undefined, "the candles are on screen before the lifetime read answers");
  await act(async () => { client.setQueryData(key, { price: "10", usd: .01 }); });
  await waitFor(() => client.getQueryData<LifetimeHigh>(key)?.usd === 6 * .002, "the candles raise the high that arrived after them");
  assert.deepEqual(await after(candle(1, "9", "1")), { price: "10", usd: 6 * .002, usdAt: DAY }, "nothing higher");
  assert.deepEqual(await after(candle(1, "9", "1"), candle(2, "8", "2")), { price: "10", usd: .016, usdAt: 2 * DAY }, "a dollar high under the high in the quote coin");
  assert.deepEqual(await after(candle(3, "7", "1")), { price: "10", usd: .016, usdAt: 2 * DAY }, "its candle left the range");
  assert.deepEqual(await after(candle(4, "20", null)), { price: "10", usd: .016, usdAt: 2 * DAY }, "no dollar price in the range");
  client.setQueryData(key, { price: "10", usd: .016, par: .002 });
  assert.deepEqual(await after(candle(4, "9", null)), { price: "10", usd: 9 * .002, usdAt: 4 * DAY, par: .002 }, "a history counted at par raises at par");
  assert.deepEqual(await after(candle(4, "9", "2")), { price: "10", usd: 9 * .002, usdAt: 4 * DAY }, "a recorded price, even an equal one, ends the count at par");
  assert.deepEqual(await after(candle(4, "20", null)), { price: "10", usd: 9 * .002, usdAt: 4 * DAY });
  client.setQueryData(key, { price: "10", usd: .016 });
  const fell = { ...candle(5, "9", "3"), low: "6", close: "6", trades: 2 };
  assert.deepEqual(await draw("1s", { timestampMs: fell.bucketStart, price: "9" }, [fell]), { price: "10", usd: 6 * .003, usdAt: 5 * DAY }, "Live opened at a close carried in from before");
  assert.deepEqual(await draw("1s", undefined, [fell]), { price: "10", usd: 9 * .003, usdAt: 5 * DAY }, "Live's whole tape opens at a trade");
  assert.deepEqual(await draw("1m", undefined, [candle(6, "8", "2")], .01), { price: "10", usd: 9 * .003, usdAt: 5 * DAY }, "a higher one was saved after this chart rendered");
  assert.deepEqual(await draw("1d", undefined, [candle(7, "30", "3")]), { price: "10", usd: 9 * .003, usdAt: 5 * DAY }, "a day's average rate names no price anybody paid");
  await unmount();
});
