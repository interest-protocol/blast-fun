import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactNode } from "react";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { usdcPoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { ChartSource } from "#web/components/launchpad/chart/chart-client.ts";
import type { ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import type { ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { MarketStreamHub, type MarketStreamRequest } from "#web/components/launchpad/market-stream-hub.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { document, window } = dom;
const { init } = await import("klinecharts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartCoin } = await import("#web/components/charts/kline/chart-coin.ts");
const { PoolChart } = await import("./PoolChart.tsx");
const { FirstVisit } = await import("./FirstVisit.tsx");
const { leavePool, poolCandlesQuery, warmPoolCandles } = await import("./pool-candles.ts");
const { chartPriceRead } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
const { earlyCandlesKey, edgeCheckpoint, readPoolCandles } = await import("./pool-candles.ts");

const { CoinChart } = await import("#web/components/launchpad/chart/CoinChart.tsx");
const { CoinPageRanges } = await import("#web/components/charts/kline/chart-coin.ts");

const CANDLES = JSON.parse(readFileSync(
  new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-cetus.json", import.meta.url),
  "utf8",
)) as { provenance: { timestamp_ms: number; checkpoint: number }; migration: { curve_pool_key: string; venue_pool_key: string }; candles: { close: string }[] };
const POOL_KEY = CANDLES.migration.venue_pool_key;
const AT = CANDLES.provenance.timestamp_ms + 400;
const CONTROLS = { range: "24h", interval: "1m" } as const;

type Price = ChartPriceUpdate | null;

async function mount(t: test.TestContext, reply: (path: string, url: URL) => Response | Promise<Response>, { price, kind = "pool", wait = true, retry = shouldRetry, initialControls = CONTROLS, coinType, gcTime = 0, before, coinSource, onCoinPage = false, tryLive }: { tryLive?: { launchedMs?: number }; onCoinPage?: boolean; coinSource?: Partial<ChartSource>; before?: (client: ReturnType<typeof createTestQueryClient>) => void | Promise<void>; gcTime?: number; initialControls?: ChartControls; price?: Price; kind?: "pool" | "coin" | "legacy"; wait?: boolean; retry?: typeof shouldRetry | false; coinType?: string } = {}) {
  t.mock.method(Date, "now", () => AT);
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    const { pathname } = url;
    asked.push(pathname);
    return reply(pathname, url);
  });
  const client = createTestQueryClient({ queries: { retry, gcTime } });
  await before?.(client);
  const container = document.createElement("div");
  if (onCoinPage) container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    // The tab remembers the pools it left, and every test here opens the same one: this one was left long ago.
    t.mock.method(Date, "now", () => AT - 60_000);
    leavePool(POOL_KEY, -1, new Map());
    client.clear();
    container.remove();
  });
  const Visit = ({ children }: Readonly<{ children: ReactNode }>) => tryLive ? <FirstVisit {...tryLive}>{children}</FirstVisit> : children;
  const view = kind === "coin" ? <CoinChart
    source={{ curvePoolKey: CANDLES.migration.curve_pool_key, venuePoolKey: null, migration: null, expected: null, symbol: "KSTL", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9, ...coinSource }}
    initialControls={initialControls} compact livePreset coinType="test::coin::KSTL"
  /> : <Visit><PoolChart
    poolKey={POOL_KEY}
    symbol="KSTL"
    decimals={9}
    quote={usdcPoolQuote()}
    initialControls={initialControls}
    live
    {...coinType ? { coinType } : {}}
    uncovered={<p>The earlier sale chart</p>}
    frame={(chart) => <div data-test-frame="">{chart}</div>}
    {...price === undefined ? {} : { price }}
  /></Visit>;
  let using = client, generation = 0;
  const render = (enabled = false) => act(async () => {
    root.render(withQueryClient(using, <LiveScreen key={generation} enabled={enabled}>{kind === "legacy" ? <ChartCoin value="test::coin::KSTL">{onCoinPage ? <CoinPageRanges value={{}}>{view}</CoinPageRanges> : view}</ChartCoin> : view}</LiveScreen>));
  });
  await render();
  if (wait) await act(async () => settleQueries(client));
  const text = () => {
    const chart = kind === "pool" ? container.querySelector("[data-test-frame]") : container;
    return chart?.textContent ?? "";
  };
  const leave = () => act(async () => root.render(null));
  /** As a wallet switch does: a new chart with an empty cache takes the open one's place in one step. */
  const replace = () => {
    using = createTestQueryClient({ queries: { retry, gcTime } });
    t.after(using.clear.bind(using));
    generation += 1;
    return render();
  };
  return { asked, container, client, render, leave, replace, text };
}

const [venue, poolId] = POOL_KEY.split(":");
const CANDLE_PATH = `/api/launchpad/market/pools/${venue}/${poolId}/candles`;

test("a sale pool the market read knows draws the shared pool chart in the sale's quote", async (t) => {
  const fresh = { ...CANDLES, provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null };
  const chart = await mount(t, (path) => path === CANDLE_PATH ? Response.json(fresh) : Response.json({}, { status: 404 }));
  assert.ok(chart.asked.includes(CANDLE_PATH), "history is the pool's own candle read");
  assert.match(chart.text(), /USDC/);
  assert.doesNotMatch(chart.text(), /earlier sale chart/);
});

test("a sale pool the market read does not know keeps the sale's earlier chart after one read", async (t) => {
  const chart = await mount(t, () => Response.json({ error: { code: "not_found" } }, { status: 404 }));
  assert.match(chart.text(), /The earlier sale chart/);
  assert.equal(chart.asked.filter((path) => path === CANDLE_PATH).length, 1, "an unknown pool is asked for once");
});

for (const indexed of [true, false]) test(`a chart that joined a press's read of a pool not indexed yet asks once for itself, and ${indexed ? "draws its answer" : "keeps the earlier chart when it is still unknown"}`, async (t) => {
  const fresh = { ...CANDLES, provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null };
  const pressed = Promise.withResolvers<Response>();
  let reads = 0;
  const missing = () => Response.json({ error: { code: "not_found" } }, { status: 404 });
  const chart = await mount(t, (path) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    reads += 1;
    if (reads === 1) return pressed.promise;
    return indexed ? Response.json(fresh) : missing();
  }, { wait: false, gcTime: 60_000, before: (client) => warmPoolCandles(client, POOL_KEY, CONTROLS, true) });
  assert.equal(reads, 1, "the chart joined the press's read");
  await act(async () => { pressed.resolve(missing()); await settleQueries(chart.client); });
  await waitFor(() => reads === 2, "the chart's own read", 3_000);
  await act(async () => settleQueries(chart.client));
  if (indexed) await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "the candles", 3_000);
  else await waitFor(() => /The earlier sale chart/.test(chart.text()), "the earlier chart", 3_000);
  if (indexed) assert.doesNotMatch(chart.text(), /earlier sale chart/);
  else assert.equal(reads, 2, "and no more than that");
});

for (const known of [true, false]) test(`a sale's live pool chart reads the coin's lifetime high ${known ? "once its chart answers" : "never for a pool the market read does not know"}`, async (t) => {
  const fresh = { ...CANDLES, provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null };
  const intervals: (string | null)[] = [];
  await mount(t, (path, url) => {
    const interval = url.searchParams.get("interval");
    if (path === CANDLE_PATH) intervals.push(interval);
    // The daily read gets one day's candle, as the market read answers it.
    const day = 86_400_000;
    const page = interval === "1d" ? { ...fresh, interval, candles: [{ ...fresh.candles[0], interval, bucket_start: Math.floor(AT / day) * day }] } : fresh;
    return known && path === CANDLE_PATH ? Response.json(page) : Response.json({ error: { code: "not_found" } }, { status: 404 });
  }, { coinType: "test::coin::KSTL" });
  if (known) assert.deepEqual(intervals.filter(interval => interval === "1d"), ["1d"], "one daily read for the ATH line");
  else assert.equal(intervals.length, 1, "an unknown pool is asked for once, with no lifetime read");
});

// This fails if a read lost in a dead network holds the chart after live data is back: react-query answers a second read with the first.
test("a pool chart reads again when live data returns, whatever its first read is still waiting for", async (t) => {
  let request: MarketStreamRequest | undefined;
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) request = next;
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const fresh = { ...CANDLES, provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null };
  let down = true;
  const chart = await mount(t, (path) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    return down ? new Promise<Response>(() => {}) : Response.json(fresh);
  }, { wait: false });
  const reads = () => chart.asked.filter((path) => path === CANDLE_PATH).length;
  await waitFor(() => reads() === 1, "the first read");
  const { listener } = request!;
  await act(async () => listener.pool!(POOL_KEY, "reconnecting"));
  down = false;
  await act(async () => {
    listener.pool!(POOL_KEY, "live");
    listener.fence!(POOL_KEY, CANDLES.provenance.checkpoint, { lastEvent: CANDLES.provenance.checkpoint });
  });
  await act(async () => settleQueries(chart.client));
  assert.equal(reads(), 2);
  assert.equal(chart.client.isFetching(), 0);
  assert.match(chart.text(), /USDC/);
});

test("a listed 4h chart retains a spike and reversal in one batch before daily history, only from its pool", async t => {
  const socket = installLiveSocket();
  const gate = Promise.withResolvers<void>();
  t.after(() => { gate.resolve(); socket.restore(); });
  let request: MarketStreamRequest | undefined;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) request = next;
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    if (interval === "1d") await gate.promise;
    return Response.json({ ...CANDLES, migration: null, interval,
      provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 },
      candles: [{ ...CANDLES.candles[0], open: "2", low: "2", high: "2", close: "2", volume_usd: null, bucket_start: candleBucketStart(interval, AT), interval }],
    });
  }, { kind: "legacy", initialControls: { range: "all", interval: "4h" }, wait: false });
  await waitFor(() => request && chart.container.querySelector("[data-kline-plot]"), "4h pool chart", 5_000);
  const { listener } = request!;
  const { checkpoint } = CANDLES.provenance;
  function send(poolKey: string, price: string, at: number) {
    const cursor = String(at) + ":1:0:0";
    const provenance = { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: at, timestampMs: AT, observedAt: AT, lagMs: 0 };
    const trade = { cursor, timestampMs: AT, digest: "1".repeat(32), poolKey, venue, trader: null, side: "buy", kind: "buy", quoteAmount: 5n, memeAmount: 3n, price, volumeUsd: null, venueSwap: null };
    listener.frame!({ type: "trade", cursor, checkpoint: at, timestampMs: AT, poolKey, provenance, trade } as unknown as Parameters<NonNullable<typeof listener.frame>>[0], 1);
  }
  await act(async () => {
    listener.pool!(POOL_KEY, "live");
    listener.fence!(POOL_KEY, checkpoint, { lastEvent: checkpoint });
    send("other", "9", checkpoint + 1);
    send(POOL_KEY, "3", checkpoint + 2);
    send(POOL_KEY, "2", checkpoint + 3);
  });
  const key = ["coin-all-time-high", "test::coin::KSTL"];
  assert.equal(chart.client.getQueryData(key), undefined);
  await act(async () => { gate.resolve(); await settleQueries(chart.client); });
  await waitFor(() => chart.client.getQueryData<{ price: string }>(key)?.price === "3", "the batched trade high");
  assert.equal(chart.client.getQueryData<{ usd: number }>(key)?.usd, 3 / 10 ** usdcPoolQuote().decimals);
});

// Fails if a candle size loaded before the last trade shows the price from before it, as nothing marks it old.
test("a pool chart keeps the newest price it heard when the candle size changes with no live data", async (t) => {
  let request: MarketStreamRequest | undefined;
  const saved = window.location.href;
  const socket = installLiveSocket();
  t.after(() => { socket.restore(); window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) request = next;
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const { checkpoint } = CANDLES.provenance;
  const chart = await mount(t, (path, url) => path === CANDLE_PATH
    ? Response.json({ ...CANDLES, interval: url.searchParams.get("interval"), provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null, candles: CANDLES.candles.map((candle) => ({ ...candle, interval: url.searchParams.get("interval"), bucket_start: candleBucketStart(url.searchParams.get("interval") as CandleInterval, AT) })).slice(-1) })
    : Response.json({}, { status: 404 }));
  const { listener } = request!;
  await act(async () => {
    listener.pool!(POOL_KEY, "live");
    listener.fence!(POOL_KEY, checkpoint, { lastEvent: checkpoint });
  });
  assert.equal(chartPriceRead(POOL_KEY)?.price, CANDLES.candles.at(-1)!.close);
  const cursor = `${checkpoint + 5}:1:0:0`;
  const provenance = { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: checkpoint + 5, timestampMs: AT, observedAt: AT, lagMs: 0 } as const;
  await act(async () => {
    listener.frame!({ type: "trade", cursor, checkpoint: checkpoint + 5, timestampMs: AT, poolKey: POOL_KEY, provenance, trade: { cursor, timestampMs: AT, digest: "1".repeat(32), poolKey: POOL_KEY, venue, trader: null, side: "buy", kind: "buy", quoteAmount: 5n, memeAmount: 3n, price: "3", volumeUsd: null, venueSwap: null } } as unknown as Parameters<NonNullable<typeof listener.frame>>[0], 1);
    listener.pool!(POOL_KEY, "reconnecting");
  });
  const other = await waitFor(() => [...chart.container.querySelectorAll("button")].find(({ textContent }) => textContent === "15m"), "the candle sizes", 3_000);
  await act(async () => other!.click());
  await act(async () => settleQueries(chart.client));
  assert.deepEqual([chartPriceRead(POOL_KEY)?.price, chartPriceRead(POOL_KEY)?.behindFence], ["3", true]);
});

// This fails if a chart does not ask its pool's own trades about one that was announced and never came, so its price stays held.
for (const kind of ["pool", "coin"] as const) test(`a ${kind} chart asks its pool's trades whether an announced trade has a price`, async (t) => {
  const requests: MarketStreamRequest[] = [];
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.frame) requests.push(next);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const at = CANDLES.provenance.checkpoint + 2;
  const provenance = { ...CANDLES.provenance, checkpoint: at, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 };
  const key = kind === "pool" ? POOL_KEY : CANDLES.migration.curve_pool_key;
  const trades = Promise.withResolvers<Response>();
  let asks = 0;
  await mount(t, (path, url) => {
    if (path.endsWith("/trades")) {
      // The coin chart's own trade list reads without a checkpoint.
      if (url.searchParams.get("at") !== String(at)) return Response.json({}, { status: 404 });
      asks++;
      return trades.promise;
    }
    if (!path.endsWith("/candles") || url.searchParams.get("interval") === "1d") return Response.json({}, { status: 404 });
    return Response.json({ ...CANDLES, interval: url.searchParams.get("interval"), provenance, migration: null });
  }, { kind, wait: false });
  await waitFor(() => requests.length > 0, "the stream");
  const { listener } = requests.at(-1)!;
  const announced = `${at}:1:0:0`;
  await act(async () => {
    listener.pool!(key, "live");
    listener.fence!(key, at, { lastEvent: at, last: announced, announced });
  });
  await waitFor(() => chartPriceRead(key)?.behindFence === true, "the close, held", 3_000);
  assert.equal(asks, 1);
  const { trades: [row] } = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
  // A curve's trades are never pool swaps.
  const shape = kind === "pool" ? {} : { kind: "sell", venue_swap: null };
  await act(async () => trades.resolve(Response.json({ provenance, trades: [{ ...row, ...shape, pool_key: key, venue: key.split(":")[0], cursor: announced, checkpoint: at }] })));
  await waitFor(() => chartPriceRead(key)?.price === CANDLES.candles.at(-1)!.close && !chartPriceRead(key)?.behindFence, "the close, confirmed", 3_000);
});

test("a page that holds its price to its own rule decides the chart's current price", async (t) => {
  const fresh = { ...CANDLES, provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 }, migration: null };
  const confirmed: NonNullable<Price> = {
    price: CANDLES.candles.at(-1)!.close, poolKey: POOL_KEY, cursor: null,
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 1, timestampMs: AT, observedAt: AT, lagMs: 0 },
  };
  const chart = await mount(t, (path) => path === CANDLE_PATH ? Response.json(fresh) : Response.json({}, { status: 404 }), { price: confirmed });
  assert.doesNotMatch(chart.text(), /Last close—/, "the page's confirmed price is the chart's current price");
});

for (const [kind, outcome] of [["coin", "displaced"], ["pool", "displaced"], ["coin", "fresh"], ["coin", "updated"], ["pool", "updated"], ["pool", "unavailable"], ["pool", "fresh"], ["coin", "stale"], ["coin", "picked"], ["pool", "picked"], ["coin", "recovery"], ["pool", "recovery"], ["coin", "restart"], ["pool", "restart"], ["coin", "venue"], ["coin", "venue unavailable"]] as const) {
  test(`the ${kind} chart holds its plotted range during an automatic read (${outcome})`, async t => {
    const saved = window.location.href;
    t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
    const reply = Promise.withResolvers<Response>();
    let wideReads = 0;
    let recoveryReads = 0;
    let venueReads = 0;
    let restartedReads = 0;
    let restarted = false;
    const venueReply = Promise.withResolvers<Response>();
    const discovering = outcome === "venue" || outcome === "venue unavailable";
    let request: MarketStreamRequest | undefined;
    if (outcome === "recovery" || outcome === "restart" || outcome === "updated" || outcome === "displaced") {
      const socket = installLiveSocket();
      t.after(() => socket.restore());
      t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
        if (next.listener.fence) request = next;
        return { state: () => "connecting", ready: () => false, stop: () => {} };
      });
    }
    // One trade just inside 24h, with the preceding burst available in the history tail.
    const lastTrade = candleBucketStart("5m", AT - 24 * 3_600_000) + 300_000;
    const migration = { ...CANDLES.migration, timestamp_ms: lastTrade };
    const trades = Array.from({ length: 10 }, (_, index) => lastTrade - (9 - index) * 300_000);
    const history = (interval: CandleInterval) => {
      const starts = [...new Set(trades.map(at => candleBucketStart(interval, at)))];
      return { ...CANDLES, interval, migration: null,
        provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 },
        candles: starts.map(bucket_start => ({
          ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start, interval,
        })),
      };
    };
    let wideInterval: CandleInterval = "5m";
    const chart = await mount(t, (path, url) => {
      if (!path.endsWith("/candles")) return Response.json({}, { status: 404 });
      const interval = url.searchParams.get("interval") as CandleInterval;
      // The chart's lifetime (ATH) read is not the automatic wider read under test.
      if (interval === "1d") return Response.json({ ...history("1d"), candles: [] });
      if (discovering && path === CANDLE_PATH) {
        venueReads++;
        return venueReply.promise;
      }
      const checkpoint = url.searchParams.get("at");
      if (checkpoint !== null) {
        recoveryReads++;
        if (outcome === "recovery") return Response.json({}, { status: 503 });
        const answer = history(interval);
        if (outcome === "updated" || outcome === "displaced") {
          const recent = candleBucketStart("1m", AT);
          answer.candles = Array.from({ length: 12 }, (_, i) => ({ ...answer.candles[0]!, bucket_start: recent - (11 - i) * 60_000 }));
        }
        answer.provenance.checkpoint = Number(checkpoint);
        return Response.json(answer);
      }
      if (url.searchParams.get("limit") !== "2000") return Response.json(history(interval));
      if (restarted) {
        restartedReads++;
        return Response.json(history(interval));
      }
      wideInterval = interval;
      wideReads++;
      if (outcome === "displaced" && wideReads > 1) {
        const answer = history(interval);
        answer.provenance.checkpoint += 2;
        const recent = [...new Set(Array.from({ length: 12 }, (_, i) => candleBucketStart(interval, AT - i * 60_000)))].sort((a, b) => a - b);
        answer.candles.push(...recent.map(bucket_start => ({ ...answer.candles[0]!, bucket_start })));
        return Response.json(answer);
      }
      return reply.promise;
    }, { kind, wait: false, retry: false });
    await waitFor(() => wideReads, "the automatic wider read", 2000);
    const range = () => chart.container.querySelector('[aria-label^="Chart range and interval"]')?.getAttribute("aria-label");
    assert.match(range() ?? "", /24H/i);
    const plot = await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "the short candle plot", 3000);
    if (outcome === "picked") {
      const interval = Array.from(chart.container.querySelectorAll("button")).find(button => button.textContent === "15m");
      assert.ok(interval);
      await act(async () => interval.click());
    }
    const wide = history(wideInterval);
    if (outcome === "updated" || outcome === "displaced") {
      const checkpoint = wide.provenance.checkpoint + 1;
      assert.ok(request?.listener.fence);
      await act(async () => request?.listener.fence?.(request.pools[0], checkpoint, { lastEvent: checkpoint }));
      await waitFor(() => recoveryReads > 0, "new activity in the current interval");
      const currentChart = init(plot as HTMLElement)!;
      await waitFor(() => currentChart.getDataList().filter(bar => (bar.volume ?? 0) > 0 && bar.timestamp >= AT - 12 * 60_000).length >= 11, "refreshed candles on the incumbent plot");
      if (outcome !== "displaced") wide.provenance.checkpoint = checkpoint;
    }
    if (outcome === "recovery") {
      assert.ok(request?.listener.fence);
      const checkpoint = wide.provenance.checkpoint + 1;
      await act(async () => request?.listener.fence?.(request.pools[0], checkpoint, { lastEvent: checkpoint }));
      await waitFor(() => /Reconnecting…/.test(chart.text()), "the failed refresh", 2000);
      assert.ok(recoveryReads > 0);
      wide.provenance.checkpoint--;
    }
    if (outcome === "stale") wide.provenance = { ...wide.provenance, timestamp_ms: AT - 3_600_000, lag_ms: 3_600_000 };
    await act(async () => {
      const body = discovering ? { ...wide, migration } : wide;
      reply.resolve(outcome === "unavailable" ? Response.json({}, { status: 503 }) : Response.json(body));
      await settleQueries(chart.client);
    });
    if (discovering) {
      await waitFor(() => venueReads, "a newly recorded venue read", 2000);
      assert.match(range() ?? "", /24H/);
      assert.equal(chart.container.querySelector("[data-kline-plot]"), plot);
      await act(async () => {
        venueReply.resolve(outcome === "venue" ? Response.json({ ...wide, migration, candles: wide.candles.slice(-1) }) : Response.json({}, { status: 503 }));
        await settleQueries(chart.client);
      });
      assert.equal(venueReads, 1);
    }
    if (outcome === "displaced") {
      assert.match(range() ?? "", /24H/);
      t.mock.method(Date, "now", () => AT + 16_000);
      const checkpoint = wide.provenance.checkpoint + 2;
      await act(async () => request?.listener.fence?.(request.pools[0], checkpoint, { lastEvent: checkpoint }));
      await waitFor(() => wideReads === 2, "the one bounded history retry", 2_000);
      await waitFor(() => /All/.test(range() ?? ""), "fresh complete history replaces the short range", 2_000);
    }
    if (outcome === "restart") {
      assert.match(range() ?? "", /All/);
      assert.ok(request?.listener.fence);
      const checkpoint = wide.provenance.checkpoint + 1;
      await act(async () => request?.listener.fence?.(request.pools[0], checkpoint, { lastEvent: checkpoint }));
      await waitFor(() => recoveryReads, "the advanced checkpoint read", 2000);
      await act(async () => settleQueries(chart.client));
      const widePlot = chart.container.querySelector("[data-kline-plot]");
      assert.ok(widePlot);
      restarted = true;
      await chart.render(true);
      await waitFor(() => restartedReads, "a fresh read after restarting the stream", 2000);
      await waitFor(() => /Reconnecting…/.test(chart.text()), "the older read rejected", 2000);
      assert.equal(chart.container.querySelector("[data-kline-plot]"), widePlot);
    }
    if (outcome === "fresh" || outcome === "venue" || outcome === "restart" || outcome === "displaced") assert.match(range() ?? "", /All/);
    else if (outcome === "picked") assert.match(range() ?? "", /24H · 15m/);
    else {
      assert.match(range() ?? "", /24H/);
      assert.equal(chart.container.querySelector("[data-kline-plot]"), plot);
    }
    assert.equal(wideReads, outcome === "displaced" ? 2 : 1, "the wider read seeds the plot without another entry read");
  });
}

for (const width of [320, 1414]) {
  test(`legacy history keeps traded candles adjacent without changing interval at ${width}px`, async t => {
    const saved = window.location.href;
    t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
    t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => width);
    const intervals: string[] = [];
    const hour = 3_600_000;
    const end = candleBucketStart("1h", AT);
    const times = Array.from({ length: 12 }, (_, i) => end - (23 - i * 2) * hour);
    const chart = await mount(t, async (path, url) => {
      if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
      const interval = url.searchParams.get("interval")!;
      intervals.push(interval);
      return Response.json({ ...CANDLES, migration: null, interval,
        provenance: { ...CANDLES.provenance, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
        candles: times.map(bucket_start => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start, interval })),
      });
    }, { initialControls: { range: "24h", interval: "15m" }, wait: false });
    await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "pool plot", 3_000);
    await act(async () => { await settleQueries(chart.client); });
    assert.deepEqual(intervals, ["15m"], "inactivity does not cause a coarser history request");
    assert.match(chart.container.querySelector('[aria-label^="Chart range and interval"]')?.getAttribute("aria-label") ?? "", /15m/);
  });
}

test("a legacy coin keeps the venue tail on an explicitly selected quiet range", async t => {
  const before = window.location.href;
  window.history.replaceState(null, "", "/coin/test?range=1h&interval=1m");
  t.after(() => window.history.replaceState(null, "", before));
  const history = {
    ...CANDLES, migration: null, interval: "1m",
    provenance: { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 },
    candles: [4, 3, 2].map(hours => ({
      ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, interval: "1m",
      bucket_start: candleBucketStart("1m", AT - hours * 3_600_000),
    })),
  };
  const chart = await mount(t, () => Response.json(history), { kind: "legacy", initialControls: { range: "1h", interval: "1m" } });
  const drawn = await waitFor(() => {
    const plot = chart.container.querySelector<HTMLElement>("[data-kline-plot]");
    const bars = plot ? init(plot)!.getDataList() : [];
    return bars.length ? bars.map(bar => bar.timestamp) : null;
  }, "legacy venue history", 2_000);
  assert.deepEqual(drawn, history.candles.map(candle => candle.bucket_start), "the hours before the range are on the plot");
  assert.doesNotMatch(chart.text(), /Last candle|earlier candles/, "no line under the plot, so every range keeps its height");
});

for (const [width, preference, expected] of [
  // 318 candles of 15 minutes are more than any width opens on.
  [390, "auto", "4h"], [2012, "auto", "1h"], [390, "link", "15m"], [390, "saved", "15m"],
] as const) {
  test(`legacy chart opens at the expected candle size at ${width}px (${preference})`, async t => {
    const saved = window.location.href;
    const storage = "blast.coin-chart.controls";
    window.history.replaceState(null, "", preference === "link" ? "/coin/test?interval=15m" : "/coin/test");
    if (preference === "saved") window.localStorage.setItem(storage, "range=24h&interval=15m");
    t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem(storage); });
    t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => width);
    const intervals: string[] = [];
    const end = candleBucketStart("15m", AT);
    const chart = await mount(t, (path, url) => {
      if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
      intervals.push(url.searchParams.get("interval")!);
      return Response.json({ ...CANDLES, migration: null, interval: "15m",
        provenance: { ...CANDLES.provenance, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
        candles: Array.from({ length: 318 }, (_, i) => ({
          ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start: end - (317 - i) * 900_000, interval: "15m",
        })),
      });
    }, { kind: "legacy", initialControls: { range: "all", interval: "15m" } });
    await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "legacy Launch chart", 3_000);
    // The one daily read is the first price's, not the chart's.
    assert.deepEqual(intervals.filter((interval) => interval !== "1d"), ["15m"]);
    assert.ok(chart.container.querySelector('[aria-label^="Chart range and interval"]')?.getAttribute("aria-label")?.endsWith(expected));
    if (preference === "auto") {
      assert.equal(window.location.search, "");
      assert.equal(window.localStorage.getItem(storage), null);
    }
  });
}

for (const landed of [true, false]) test(`a pool's candle size is read when the pointer rests on it, and the press ${landed ? "draws that read at once" : "joins it on its way"}`, async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  const intervals: string[] = [];
  const slow = Promise.withResolvers<void>();
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    intervals.push(interval);
    if (interval === "15m" && !landed) await slow.promise;
    const end = candleBucketStart(interval, AT);
    const step = candleBucketStart(interval, AT) - candleBucketStart(interval, end - 1);
    return Response.json({ ...CANDLES, migration: null, interval,
      provenance: { ...CANDLES.provenance, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
      candles: Array.from({ length: 12 }, (_, i) => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start: end - (11 - i) * step, interval })),
    });
  }, { initialControls: { range: "all", interval: "1h" }, wait: false, gcTime: 60_000 });
  const plot = () => chart.container.querySelector("[data-kline-plot]");
  await waitFor(plot, "pool plot", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  const quarters = () => intervals.filter(interval => interval === "15m").length;
  const button = [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "15m");
  assert.ok(button);
  assert.equal(quarters(), 0, "nothing is read before the trader reaches for it");
  const over = Object.assign(new window.MouseEvent("pointerover", { bubbles: true }), { pointerType: "mouse" });
  await act(async () => { button.dispatchEvent(over); });
  await waitFor(() => quarters() === 1, "the early read");
  if (landed) await act(async () => { await settleQueries(chart.client); });
  await act(async () => button.click());
  const loading = () => /intervalStatus/.test(chart.container.innerHTML);
  assert.equal(loading(), !landed, "candles that landed are drawn with the press");
  await act(async () => { slow.resolve(); await settleQueries(chart.client); });
  await waitFor(plot, "the picked size", 3_000);
  const period = () => init(chart.container.querySelector<HTMLElement>("[data-kline-plot]")!)!.getPeriod();
  await waitFor(() => period()?.type === "minute" && period()?.span === 15, "the quarter hour's candles", 2_000);
  assert.equal(quarters(), 1, "the press starts no second read");
  const hour = [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "1h");
  assert.ok(hour);
  const hours = intervals.filter(interval => interval === "1h").length;
  await act(async () => hour.click());
  assert.equal(loading(), false, "a size already seen is back at once");
  await waitFor(() => period()?.type === "hour", "the hour's candles", 2_000);
  assert.equal(intervals.filter(interval => interval === "1h").length, hours, "and is not read again");
});

for (const aged of [false, true]) test(aged ? "a candle size read a while ago is read again with the press" : "returning to a candle size never brings back a price from before the newest trade", async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  const [older, newer] = ["1", "2"];
  const { checkpoint } = CANDLES.provenance;
  // What the server knows now, and the quarter hours it was asked for.
  let latest = { close: older, checkpoint };
  let quarters = 0;
  const gate = Promise.withResolvers<void>();
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    if (interval === "15m" && ++quarters === 2) await gate.promise;
    const end = candleBucketStart(interval, AT);
    return Response.json({ ...CANDLES, migration: null, interval,
      provenance: { ...CANDLES.provenance, checkpoint: latest.checkpoint, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
      candles: [{ ...CANDLES.candles[0], open: older, low: older, high: latest.close, close: latest.close, bucket_start: end, interval }],
    });
  }, { initialControls: { range: "all", interval: "15m" }, wait: false, gcTime: 60_000 });
  const settle = () => act(async () => { await settleQueries(chart.client); });
  const press = (interval: string) => act(async () => [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === interval)!.click());
  const drawn = () => init(chart.container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const plotted = () => drawn().getDataList().at(-1);
  await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "pool plot", 3_000);
  await settle();
  const before = plotted()!.close;
  if (!aged) latest = { close: newer, checkpoint: checkpoint + 5 };
  await press("1h");
  await settle();
  if (aged) {
    latest = { close: newer, checkpoint: checkpoint + 5 };
    t.mock.method(Date, "now", () => AT + 16_000);
  }
  await press("15m");
  if (!aged) assert.notEqual(chartPriceRead(POOL_KEY)?.price, older);
  // Sooner than the poll, which waits a second at least.
  assert.deepEqual(drawn().getPeriod(), { type: "minute", span: 15 }, "the size already seen is back at once");
  assert.equal(chart.container.querySelector("[data-plot-status]")?.getAttribute("aria-label"), "Updating price", "and is marked until its read lands");
  await waitFor(() => quarters === 2, "the newer read", 700);
  await act(async () => gate.resolve());
  await settle();
  await waitFor(() => drawn().getPeriod()?.type === "minute" && plotted()!.close === before * 2, "the newer candles", 2_000);
  assert.equal(chartPriceRead(POOL_KEY)?.price, newer);
});

for (const outcome of ["same price", "no price", "refused"] as const) test(`a saved candle size after a trade at the ${outcome === "refused" ? "same price, with early reads refused" : outcome}`, async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  let request: MarketStreamRequest | undefined;
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) request = next;
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const { checkpoint } = CANDLES.provenance;
  let known = checkpoint;
  const reads: Record<string, number> = {};
  const gate = Promise.withResolvers<void>();
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    reads[interval] = (reads[interval] ?? 0) + 1;
    if (interval === "15m" && reads[interval] > 1) await gate.promise;
    if (interval === "4h") return Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "retry-after": "60" } });
    // A read that names no trade can be answered from a cache as old as the page.
    const at = interval === "15m" && !url.searchParams.has("at") ? checkpoint : known;
    return Response.json({ ...CANDLES, migration: null, interval,
      provenance: { ...CANDLES.provenance, checkpoint: at, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
      candles: [{ ...CANDLES.candles[0], open: "1", low: "1", high: "1", close: "1", volume_quote: String(at + (interval === "15m" ? 0 : 1_000)), bucket_start: candleBucketStart(interval, AT), interval }],
    });
  }, { initialControls: { range: "all", interval: "15m" }, wait: false, gcTime: 60_000 });
  const settle = () => act(async () => { await settleQueries(chart.client); });
  const button = (interval: string) => [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === interval)!;
  await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "pool plot", 3_000);
  await settle();
  if (outcome === "refused") {
    await act(async () => { button("4h").dispatchEvent(Object.assign(new window.MouseEvent("pointerover", { bubbles: true }), { pointerType: "mouse" })); });
    await waitFor(() => reads["4h"] === 1, "the early read");
    await settle();
    await act(async () => { button("4h").dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true })); });
    await settle();
    assert.equal(reads["4h"], 1, "a refused early read is not repeated by reaching again");
    return;
  }
  known = checkpoint + 5;
  await act(async () => button("1h").click());
  await settle();
  if (outcome === "no price") await act(async () => request!.listener.fence!(POOL_KEY, known + 1, { lastEvent: known + 1, priceMissing: true }));
  const before = reads["15m"]!;
  await act(async () => button("15m").click());
  if (outcome === "no price") assert.equal(chartPriceRead(POOL_KEY)?.price ?? null, null, "the price from before that trade stays away");
  await waitFor(() => reads["15m"] === before + 1, "a read of the trade the saved candles miss", 700);
  await act(async () => gate.resolve());
  await settle();
  const volume = () => init(chart.container.querySelector<HTMLElement>("[data-kline-plot]")!)!.getDataList().at(-1)!.volume! * 10 ** usdcPoolQuote().decimals;
  await waitFor(() => Math.round(volume()) === known, "that trade's volume", 2_000);
  if (outcome === "no price") assert.equal(chartPriceRead(POOL_KEY)?.price ?? null, null, "nor does the read that landed bring it back");
});

for (const next of ["another size", "the same size"] as const) test(`a new candle size the server is behind on draws what it has, and ${next === "another size" ? "the next size still asks for the trade it misses" : "catches up once a refusal's wait is over"}`, async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  let request: MarketStreamRequest | undefined;
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) request = next;
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const { checkpoint } = CANDLES.provenance;
  const known = checkpoint + 5;
  const asked: string[] = [];
  let refusedAt = 0;
  const readAfter: number[] = [];
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    const at = url.searchParams.get("at");
    asked.push(`${interval} ${at ?? "any"}`);
    if (interval === "15m" && refusedAt) readAfter.push(performance.now() - refusedAt);
    else if (interval === "15m" && at) {
      refusedAt = performance.now();
      return Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "retry-after": "4" } });
    }
    return Response.json({ ...CANDLES, migration: null, interval,
      provenance: { ...CANDLES.provenance, checkpoint: interval === "1h" || at ? known : checkpoint, timestamp_ms: AT - 400, observed_ms: AT, lag_ms: 400 },
      candles: [{ ...CANDLES.candles[0], open: "1", low: "1", high: "1", close: "1", volume_quote: String(interval === "1h" || at ? known : checkpoint), bucket_start: candleBucketStart(interval, AT), interval }],
    });
  }, { initialControls: { range: "all", interval: "1h" }, wait: false, gcTime: 60_000 });
  const drawn = () => {
    const plot = chart.container.querySelector<HTMLElement>("[data-kline-plot]");
    if (!plot) return null;
    const { type, span } = init(plot)!.getPeriod()!;
    return `${span} ${type}, volume ${Math.round(init(plot)!.getDataList().at(-1)!.volume! * 10 ** usdcPoolQuote().decimals)}`;
  };
  const press = (interval: string) => act(async () => [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === interval)!.click());
  await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "pool plot", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  await press("15m");
  await act(async () => request!.listener.fence!(POOL_KEY, known, { lastEvent: known }));
  const older = `15 minute, volume ${checkpoint}`;
  await waitFor(() => drawn() === older, "the older candles rather than an error", 2_000);
  if (next === "the same size") {
    // The stream's own retry is due within three seconds, and the hub gives the pool up meanwhile: what is drawn stays.
    await act(async () => request!.listener.pool!(POOL_KEY, "unavailable", 0));
    let lost = false;
    await waitFor(() => {
      lost ||= drawn() === older && /Reconnecting/.test(chart.container.textContent!);
      return drawn() === `15 minute, volume ${known}`;
    }, "the trade it missed", 8_000);
    assert.equal(lost, false, "the wait never reads as a lost connection");
    assert.ok(readAfter[0]! >= 3_990, `read again after ${Math.round(readAfter[0]!)} ms`);
    return;
  }
  await press("4h");
  await waitFor(() => asked.includes(`4h ${known}`), "the next size still reaches the newest trade seen", 2_000);
});

for (const read of ["just now", "on its way", "a while ago"] as const) test(`a pool chart opens on candles this tab read ${read}`, async t => {
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  const controls = { range: "all", interval: "15m" } as const;
  const gate = Promise.withResolvers<void>();
  let candles = 0;
  let late = false;
  const chart = await mount(t, async (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    if (url.searchParams.get("interval") !== "15m") return Response.json({}, { status: 404 });
    candles += 1;
    if (read === "on its way" || late) await gate.promise;
    const now = late ? AT + 20_000 : AT;
    return Response.json({ ...CANDLES, migration: null, interval: "15m",
      provenance: { ...CANDLES.provenance, timestamp_ms: now - 400, observed_ms: now, lag_ms: 400 },
      candles: [{ ...CANDLES.candles[0], bucket_start: candleBucketStart("15m", AT), interval: "15m" }],
    });
  }, { initialControls: controls, wait: false, gcTime: 60_000, before: async (client) => {
    warmPoolCandles(client, POOL_KEY, controls);
    if (read === "on its way") return;
    await settleQueries(client);
    if (read === "just now") return;
    late = true;
    t.mock.method(Date, "now", () => AT + 20_000);
  } });
  const plot = () => chart.container.querySelector("[data-kline-plot]");
  if (read === "on its way") {
    assert.equal(plot(), null);
    await act(async () => gate.resolve());
  }
  await waitFor(plot, "the candles", 3_000);
  const price = () => chartPriceRead(POOL_KEY)?.price ?? null;
  if (read === "a while ago") {
    assert.equal(price(), null, "candles from the last visit name no current price");
    assert.equal(chart.container.querySelector("[data-plot-status]")?.getAttribute("aria-label"), "Updating price");
    await act(async () => gate.resolve());
  }
  await act(async () => { await settleQueries(chart.client); });
  await waitFor(() => price() !== null, "the current price", 1_000);
  assert.equal(candles, read === "a while ago" ? 2 : 1, "the chart repeats no read that is still good");
});

/** A 15m page whose only candle says which one it is, by its volume, and closes at `price`. */
const opening15m = { range: "all", interval: "15m" } as const;
const page15m = (checkpoint: number, price = "1", at = AT - 400) => ({ ...CANDLES, migration: null, interval: "15m",
  provenance: { ...CANDLES.provenance, checkpoint, timestamp_ms: at, observed_ms: at + 400, lag_ms: 400 },
  candles: [{ ...CANDLES.candles[0], open: price, low: price, high: price, close: price, volume_quote: String(checkpoint), bucket_start: candleBucketStart("15m", AT), interval: "15m" }],
});
const drawnRead = (container: HTMLElement, decimals = usdcPoolQuote().decimals) => {
  const plot = container.querySelector<HTMLElement>("[data-kline-plot]");
  return plot ? Math.round(init(plot)!.getDataList().at(-1)!.volume! * 10 ** decimals) : null;
};
const shownPrice = () => chartPriceRead(POOL_KEY)?.price ?? null;
const edgeCopy = (body: object) => Response.json(body, { headers: { "x-vercel-cache": "STALE" } });
/** The chart's 15m reads, answered by `answer`; every other read is not found. */
const reads15m = (answer: (url: URL, count: number) => Response | Promise<Response>) => {
  const asked: string[] = [];
  const reply = (path: string, url: URL) => {
    if (path !== CANDLE_PATH || url.searchParams.get("interval") !== "15m") return Response.json({}, { status: 404 });
    asked.push(url.searchParams.has("opening") ? "opening" : `at ${url.searchParams.get("at") ?? "any"}`);
    return answer(url, asked.length);
  };
  return { asked, reply };
};
/** Holds the chart's waits of 200 ms and longer until `pass`, so a busy machine cannot let one run out while the plot is still being drawn. */
function heldWaits(t: test.TestContext) {
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  const waits = new Map<unknown, Readonly<{ at: number; run: () => void }>>();
  let now = 0;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms = 0) => {
    if (ms < 200) return start(run, ms);
    const timer = start(() => {}, 0);
    waits.set(timer, { at: now + ms, run });
    return timer;
  }) as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", ((timer) => { waits.delete(timer); stop(timer); }) as typeof clearTimeout);
  return (ms: number) => act(async () => {
    now += ms;
    for (const [timer, { at, run }] of [...waits].sort(([, a], [, b]) => a.at - b.at)) if (at <= now && waits.delete(timer)) run();
  });
}
function streamed(t: test.TestContext) {
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  const requests: MarketStreamRequest[] = [];
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) requests.push(next);
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  return () => requests.at(-1)!.listener;
}

for (const [name, { pressed, ageMs, drawn }] of Object.entries({
  "a pressed coin": { pressed: true, ageMs: 240_000, drawn: true },
  "a coin opened by its address": { pressed: false, ageMs: 240_000, drawn: true },
  "a browser clock that makes old candles look new": { pressed: false, ageMs: 400, drawn: true },
  "candles over five minutes old": { pressed: false, ageMs: 301_000, drawn: false },
})) test(`a pool chart's first view, given old candles by the edge, ${drawn ? "draws them without a price" : "waits"} until its own read lands: ${name}`, async t => {
  streamed(t);
  heldWaits(t);
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(100, "1", AT - ageMs));
    await gate.promise;
    return Response.json(page15m(105, "2"));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: pressed ? (client) => warmPoolCandles(client, POOL_KEY, opening15m, true) : undefined });
  await waitFor(() => asked.length === 2, "the chart's own read");
  if (drawn) {
    await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
    assert.equal(chart.container.querySelector("[data-plot-status]")?.getAttribute("aria-label"), "Updating price");
  } else {
    await act(async () => {});
    assert.equal(drawnRead(chart.container), null);
  }
  assert.equal(shownPrice(), null, "old candles name no current price");
  await act(async () => gate.resolve());
  await waitFor(() => drawnRead(chart.container) === 105, "its own candles in their place");
  assert.equal(shownPrice(), "2");
  assert.deepEqual(asked, ["opening", "at any"], "one early answer, then one read of its own");
});

test("the edge's old candles leave out those from before a chosen range, as the chart's own read does", async t => {
  streamed(t);
  const day = { range: "24h", interval: "15m" } as const;
  const newest = candleBucketStart("15m", AT);
  const answer = (at: number) => ({ ...page15m(100, "1", at), candles: [320, 310, 300, 4, 3, 2, 1, 0].map((ago) => ({ ...page15m(100).candles[0], bucket_start: newest - ago * 15 * 60_000 })) });
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url) => {
    if (url.searchParams.has("opening")) return edgeCopy(answer(AT - 240_000));
    await gate.promise;
    return Response.json(answer(AT - 400));
  });
  const chart = await mount(t, reply, { initialControls: day, wait: false, gcTime: 60_000 });
  const bars = () => { const plot = chart.container.querySelector<HTMLElement>("[data-kline-plot]"); return plot ? init(plot)!.getDataList().length : 0; };
  await waitFor(() => asked.length === 2 && bars() > 0, "the old candles");
  assert.equal(bars(), 5);
  await act(async () => gate.resolve());
  await waitFor(() => shownPrice() !== null, "its own candles", 3_000);
  assert.equal(bars(), 5);
});

test("a chart's own read from before the edge's candles is read again, and never takes their place", async t => {
  streamed(t);
  const { asked, reply } = reads15m((url) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(105, "2", AT - 6_000));
    return Response.json(url.searchParams.has("at") ? page15m(106, "3") : page15m(100, "1", AT - 9_000));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000 });
  const prices = new Set<string | null>();
  await waitFor(() => { prices.add(shownPrice()); return drawnRead(chart.container) === 106; }, "the newest candles", 3_000);
  assert.equal(shownPrice(), "3");
  assert.ok(!prices.has("1"), "the older price never shows");
  assert.deepEqual(asked, ["opening", "at any", "at 105"]);
});

test("a press's own read from before the edge's candles names no price, though both landed before the chart opened", async t => {
  streamed(t);
  const { asked, reply } = reads15m((url) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(105, "2", AT - 6_000));
    return Response.json(url.searchParams.has("at") ? page15m(106, "3") : page15m(100, "1", AT - 9_000));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    warmPoolCandles(client, POOL_KEY, opening15m, true);
    await settleQueries(client);
    assert.equal(asked.length, 2);
  } });
  const prices = new Set<string | null>([shownPrice()]);
  await waitFor(() => { prices.add(shownPrice()); return shownPrice() === "3"; }, "the current price", 3_000);
  assert.ok(!prices.has("1"), "the older price never shows");
  await waitFor(() => drawnRead(chart.container) === 106, "the newest candles", 3_000);
  assert.equal(asked.at(-1), "at 105");
});

test("a press's read that answers not found leaves the edge's candles as what the chart's own read must reach", async t => {
  streamed(t);
  const pressed = Promise.withResolvers<Response>();
  const { asked, reply } = reads15m((url, count) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(105, "2", AT - 6_000));
    if (count === 2) return pressed.promise;
    return Response.json(url.searchParams.has("at") ? page15m(106, "3") : page15m(100, "1", AT - 9_000));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: (client) => warmPoolCandles(client, POOL_KEY, opening15m, true) });
  await waitFor(() => drawnRead(chart.container) === 105, "the edge's candles", 3_000);
  await act(async () => pressed.resolve(Response.json({ error: { code: "not_found" } }, { status: 404 })));
  const shown = new Set<unknown>();
  await waitFor(() => { shown.add(shownPrice()).add(drawnRead(chart.container)); return shownPrice() === "3"; }, "the current price", 3_000);
  assert.ok(!shown.has("1") && !shown.has(100), "neither the older price nor its candles show");
  assert.deepEqual(asked, ["opening", "at any", "at any", "at 105"]);
});

test("a pool not found twice and pressed again keeps the edge's candles of the visit before as what its read must reach", async t => {
  streamed(t);
  const missing = () => Response.json({ error: { code: "not_found" } }, { status: 404 });
  let found = false;
  const { asked, reply } = reads15m((url) => {
    if (url.searchParams.has("at")) return Response.json(page15m(106, "3"));
    if (found) return Response.json(page15m(100, "1", AT - 9_000));
    return url.searchParams.has("opening") ? edgeCopy(page15m(105, "2", AT - 6_000)) : missing();
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: (client) => warmPoolCandles(client, POOL_KEY, opening15m, true) });
  await waitFor(() => /The earlier sale chart/.test(chart.text()), "the pool to be unknown", 3_000);
  assert.deepEqual(asked, ["opening", "at any", "at any"]);
  await chart.leave();
  found = true;
  warmPoolCandles(chart.client, POOL_KEY, opening15m, true);
  await act(async () => settleQueries(chart.client));
  await chart.render();
  const shown = new Set<unknown>([shownPrice(), drawnRead(chart.container)]);
  await waitFor(() => { shown.add(shownPrice()).add(drawnRead(chart.container)); return shownPrice() === "3"; }, "the current price", 3_000);
  assert.ok(!shown.has("1") && !shown.has(100), "neither the older price nor its candles show");
});

test("an old edge copy that lands after newer early candles leaves them, and how far the chart's read must reach", async t => {
  streamed(t);
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url, count) => {
    if (count === 1) return Response.json(page15m(105, "2", AT - 6_000));
    if (url.searchParams.has("at")) return Response.json(page15m(106, "3"));
    if (!url.searchParams.has("opening")) return Response.json(page15m(100, "1", AT - 9_000));
    await gate.promise;
    return edgeCopy(page15m(99, "1", AT - 20_000));
  });
  let newer: unknown;
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    newer = await readPoolCandles(POOL_KEY, opening15m, new AbortController().signal, null);
    warmPoolCandles(client, POOL_KEY, opening15m, true);
  } });
  await waitFor(() => asked.length === 2, "the press's read");
  // As `keepVisit` does with candles made from another size's.
  await act(async () => { chart.client.setQueryData(earlyCandlesKey(POOL_KEY, opening15m), newer); });
  await waitFor(() => drawnRead(chart.container) === 105, "the newer candles", 3_000);
  await act(async () => gate.resolve());
  const shown = new Set<unknown>();
  await waitFor(() => { shown.add(shownPrice()).add(drawnRead(chart.container)); return shownPrice() === "3"; }, "the current price", 3_000);
  assert.ok(!shown.has("1") && !shown.has(99) && !shown.has(100), "neither the older price nor older candles show");
  assert.deepEqual(asked.slice(1), ["opening", "at any", "at 105"]);
});

test("a press's read tried again after a failure keeps the edge's candles it already gave", async t => {
  const { asked, reply } = reads15m((url, count) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(count === 1 ? 105 : 100, "2", AT - 6_000));
    return count === 2 ? Response.json({ error: { code: "service_unavailable" } }, { status: 503 }) : Response.json(page15m(106, "3"));
  });
  const { client } = await mount(t, reply, { kind: "legacy", wait: false, gcTime: 60_000 });
  asked.length = 0;
  warmPoolCandles(client, POOL_KEY, opening15m, true);
  await waitFor(() => asked.length === 3, "the second try", 10_000);
  assert.deepEqual(asked, ["opening", "at any", "at any"]);
  assert.equal(edgeCheckpoint(client, POOL_KEY, opening15m), 105);
});

test("a coin pressed again keeps its last visit's candles when the press's read is from before them", async t => {
  streamed(t);
  const { asked, reply } = reads15m((url) => url.searchParams.has("at") ? new Promise<Response>(() => {}) : Response.json(asked.length === 1 ? page15m(105, "2", AT - 20_000) : page15m(100, "1", AT - 30_000)));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    await client.fetchQuery(poolCandlesQuery(POOL_KEY, opening15m));
    warmPoolCandles(client, POOL_KEY, opening15m, true);
    await settleQueries(client);
    assert.equal(asked.length, 2);
  } });
  await waitFor(() => drawnRead(chart.container) !== null, "the first candles", 3_000);
  assert.equal(drawnRead(chart.container), 105);
  assert.equal(shownPrice(), null);
});

test("the edge's candles are drawn over an older read of the press, though both landed before the chart opened", async t => {
  streamed(t);
  const { reply } = reads15m((url) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(105, "2", AT - 6_000));
    return url.searchParams.has("at") ? new Promise<Response>(() => {}) : Response.json(page15m(100, "1", AT - 9_000));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    warmPoolCandles(client, POOL_KEY, opening15m, true);
    await settleQueries(client);
  } });
  await waitFor(() => drawnRead(chart.container) !== null, "the first candles", 3_000);
  assert.equal(drawnRead(chart.container), 105);
});

test("the edge's candles leave the chart at five minutes, whatever its own read does", async t => {
  streamed(t);
  const pass = heldWaits(t);
  const { asked, reply } = reads15m((url) => url.searchParams.has("opening") ? edgeCopy(page15m(100, "1", AT - 299_000)) : new Promise<Response>(() => {}));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000 });
  await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
  await pass(999);
  assert.equal(drawnRead(chart.container), 100);
  await pass(1);
  assert.equal(drawnRead(chart.container), null);
  assert.equal(asked.length, 2);
});

for (const leftMs of [1_000, 400]) test(`candles from the last visit leave the chart at five minutes and stay away, whatever its own read does: ${leftMs} ms before`, async t => {
  streamed(t);
  const pass = heldWaits(t);
  const { reply } = reads15m((_, count) => count === 1 ? Response.json(page15m(100, "1", AT - 300_000 + leftMs)) : new Promise<Response>(() => {}));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => { await client.fetchQuery(poolCandlesQuery(POOL_KEY, opening15m)); } });
  await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
  await pass(leftMs);
  assert.equal(drawnRead(chart.container), null);
  // The notice is due 800 ms after the opening: it must not bring them back.
  await pass(2_000);
  assert.equal(drawnRead(chart.container), null);
});

test("an old empty answer from the edge draws nothing and keeps no later read from the chart", async t => {
  streamed(t);
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url) => {
    if (url.searchParams.has("opening")) return edgeCopy({ ...page15m(100, "1", AT - 60_000), candles: [] });
    await gate.promise;
    return Response.json(page15m(105, "2"));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    warmPoolCandles(client, POOL_KEY, opening15m, true);
    await waitFor(() => asked.length === 2, "the press's own read");
  } });
  await act(async () => gate.resolve());
  await waitFor(() => drawnRead(chart.container) === 105, "the candles", 3_000);
  assert.equal(asked.length, 2);
});

for (const pressed of [false, true]) test(`only a chart's very first read may be answered by old candles, not the next size picked before it lands${pressed ? ", though the press began it" : ""}`, async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  streamed(t);
  const asked: string[] = [];
  const chart = await mount(t, (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval");
    asked.push(`${interval}${url.searchParams.has("opening") ? " opening" : ""}`);
    return url.searchParams.has("opening") ? edgeCopy(page15m(100, "1", AT - 60_000)) : new Promise<Response>(() => {});
  }, { initialControls: opening15m, wait: false, gcTime: 60_000, ...pressed && { before: (client) => warmPoolCandles(client, POOL_KEY, opening15m, true) } });
  await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
  await act(async () => [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "5m")!.click());
  await waitFor(() => asked.some((read) => read.startsWith("5m")), "the next size");
  assert.deepEqual(asked.filter((read) => read !== "1d"), ["15m opening", "15m", "5m"]);
});

test("a coin reopened at once never goes back to a price from before the last trade its stream told of", async t => {
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url, count) => {
    if (count > 2 && url.searchParams.has("at")) await gate.promise;
    // The stream told of a trade at +5, which every plain read still lacks: the CDN keeps those ten seconds.
    return Response.json(url.searchParams.has("at") ? page15m(checkpoint + 5, "2") : page15m(checkpoint, "1"));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, gcTime: 60_000 });
  await waitFor(() => shownPrice() === "1", "the first price", 3_000);
  await act(async () => listener().fence!(POOL_KEY, checkpoint + 5, { lastEvent: checkpoint + 5 }));
  await waitFor(() => shownPrice() === "2", "the newer price", 3_000);
  const before = asked.length;
  await chart.leave();
  const confirmed = new Set<string | null>();
  await chart.render();
  await waitFor(() => {
    const read = chartPriceRead(POOL_KEY);
    if (!read?.behindFence) confirmed.add(read?.price ?? null);
    return asked.length > before && drawnRead(chart.container) !== null;
  }, "the reopened chart's read", 3_000);
  await act(async () => gate.resolve());
  await waitFor(() => { if (!chartPriceRead(POOL_KEY)?.behindFence) confirmed.add(shownPrice()); return drawnRead(chart.container) === checkpoint + 5; }, "the newer candles", 5_000);
  assert.deepEqual([...confirmed].filter(Boolean), [], "trades made meanwhile may have moved either price");
  await act(async () => listener().fence!(POOL_KEY, checkpoint + 5, { lastEvent: checkpoint + 5 }));
  await waitFor(() => drawnRead(chart.container) === checkpoint + 5 && !chartPriceRead(POOL_KEY)?.behindFence, "the current price", 5_000);
  assert.equal(shownPrice(), "2");
});

for (const [away, awayMs] of [["at once", 0], ["after 31 s", 31_000], ["with a new query cache, as after a wallet switch", 0]] as const) test(`a coin left before its own candles landed keeps word of a trade without a price: opened again ${away}`, async t => {
  let now = AT;
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  const { asked, reply } = reads15m((url, count) => count === 2 ? new Promise<Response>(() => {}) : Response.json(page15m(count === 1 ? checkpoint : url.searchParams.has("at") ? checkpoint + 9 : checkpoint + 5, url.searchParams.has("at") ? "2" : "1", count === 1 ? AT - 20_000 : now)));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => { await client.fetchQuery(poolCandlesQuery(POOL_KEY, opening15m)); } });
  await waitFor(() => drawnRead(chart.container) === checkpoint && asked.length === 2, "the held candles", 3_000);
  await act(async () => listener().fence!(POOL_KEY, checkpoint + 5, { lastEvent: checkpoint + 5, priceMissing: true }));
  await chart.leave();
  await act(async () => { await chart.client.cancelQueries(); });
  if (away.startsWith("with")) chart.client.clear();
  now = AT + awayMs;
  t.mock.method(Date, "now", () => now);
  const before = asked.length;
  const prices = new Set<string | null>();
  await chart.render();
  await waitFor(() => { prices.add(shownPrice()); return asked.length > before && drawnRead(chart.container) === checkpoint + 5; }, "the reopened chart's candles", 3_000);
  prices.add(shownPrice());
  assert.deepEqual([...prices], [null]);
  const priced = `${checkpoint + 9}:0:0:0`;
  await act(async () => listener().fence!(POOL_KEY, checkpoint + 9, { lastEvent: checkpoint + 9, last: priced, priced }));
  await waitFor(() => shownPrice() === "2", "the price of a later trade", 3_000);
});

for (const [away, awayMs] of [["at once", 0], ["after 31 s", 31_000], ["with a new query cache, as after a wallet switch", 0]] as const) test(`a price held for a trade that was only announced stays held on the coin's next chart: opened again ${away}`, async t => {
  let now = AT;
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  const reach = checkpoint + 5;
  const { asked, reply } = reads15m(() => Response.json(page15m(reach, "1", now)));
  const chart = await mount(t, reply, { initialControls: opening15m, gcTime: 60_000 });
  const announced = `${reach}:0:0:0`;
  await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach, last: announced, announced }));
  await waitFor(() => drawnRead(chart.container) === reach && chartPriceRead(POOL_KEY)?.behindFence === true, "the held price", 3_000);
  await chart.leave();
  if (away.startsWith("with")) chart.client.clear();
  now = AT + awayMs;
  t.mock.method(Date, "now", () => now);
  const before = asked.length;
  await chart.render();
  // The stream's own word of the trade can be gone by then.
  await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach }));
  const confirmed = new Set<string | null>();
  await waitFor(() => { if (chartPriceRead(POOL_KEY) && !chartPriceRead(POOL_KEY)!.behindFence) confirmed.add(shownPrice()); return asked.length > before && drawnRead(chart.container) === reach; }, "the reopened chart's candles", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  if (chartPriceRead(POOL_KEY) && !chartPriceRead(POOL_KEY)!.behindFence) confirmed.add(shownPrice());
  assert.deepEqual([...confirmed].filter(Boolean), [], "candles do not say whether that trade has a price");
  const priced = `${reach + 1}:0:0:0`;
  await act(async () => listener().fence!(POOL_KEY, reach + 1, { lastEvent: reach, last: priced, priced }));
  await waitFor(() => shownPrice() === "1" && !chartPriceRead(POOL_KEY)?.behindFence, "the price, once a later trade has one", 3_000);
});

for (const settled of [false, true]) for (const [away, awayMs] of [["at once", 0], ["after 31 s", 31_000]] as const) test(`a busy server's wait for the newest trade is kept on the coin's next chart${settled ? ", though a later trade had a price" : ""}: opened again ${away}`, async t => {
  let now = AT, asks = 0;
  const listener = streamed(t);
  const reach = CANDLES.provenance.checkpoint + 5;
  const { asked, reply } = reads15m(() => Response.json(page15m(reach, "1", now)));
  const chart = await mount(t, (path, url) => {
    if (!path.endsWith("/trades")) return reply(path, url);
    asks++;
    return Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "retry-after": "60" } });
  }, { initialControls: opening15m, gcTime: 60_000 });
  const announced = `${reach}:0:0:0`;
  await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach, last: announced, announced }));
  await waitFor(() => asks > 0, "the newest trade's read", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  const later = `${reach + 1}:0:0:0`;
  if (settled) await act(async () => listener().fence!(POOL_KEY, reach + 1, { lastEvent: reach, last: later, priced: later }));
  await chart.leave();
  now = AT + awayMs;
  t.mock.method(Date, "now", () => now);
  const [before, askedBefore] = [asked.length, asks];
  await chart.render();
  const lost = settled ? `${reach + 2}:0:0:0` : announced;
  await act(async () => listener().fence!(POOL_KEY, reach + 2, { lastEvent: reach, last: lost, announced: lost }));
  await waitFor(() => (awayMs === 0 || asked.length > before) && drawnRead(chart.container) === reach, "the reopened chart's candles", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  assert.equal(asks, askedBefore);
});

for (const settled of [false, true]) test(`a wallet switch on an open chart ${settled ? "brings back no lack of a price that a later trade ended" : "keeps word of a trade without a price"}`, async t => {
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  let reach = checkpoint;
  const { reply } = reads15m(() => Response.json(page15m(reach, reach > checkpoint + 5 ? "2" : "1", AT)));
  const chart = await mount(t, reply, { initialControls: opening15m, gcTime: 60_000 });
  await waitFor(() => shownPrice() === "1", "the first price", 3_000);
  reach = checkpoint + 5;
  await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach, priceMissing: true }));
  await waitFor(() => drawnRead(chart.container) === reach && shownPrice() === null, "the trade without a price", 3_000);
  if (settled) {
    await chart.leave();
    await chart.render();
    reach = checkpoint + 9;
    const priced = `${reach}:0:0:0`;
    await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach, last: priced, priced }));
    await waitFor(() => shownPrice() === "2", "the later trade's price", 3_000);
    reach = checkpoint + 12;
  } else reach = checkpoint + 5;
  await chart.replace();
  const prices = new Set<string | null>();
  await waitFor(() => { prices.add(shownPrice()); return drawnRead(chart.container) === reach && (!settled || shownPrice() === "2"); }, "the new chart's candles", 3_000);
  if (!settled) assert.deepEqual([...prices], [null]);
});

test("a wallet switch confirms no price from before the last one shown, though the edge still answers with it", async t => {
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  let [reach, close] = [checkpoint + 9, "2"];
  const { asked, reply } = reads15m(() => Response.json(page15m(reach, close, AT)));
  const chart = await mount(t, reply, { initialControls: opening15m, gcTime: 60_000 });
  const priced = `${reach}:0:0:0`;
  await act(async () => listener().fence!(POOL_KEY, reach, { lastEvent: reach, last: priced, priced }));
  await waitFor(() => shownPrice() === "2" && !chartPriceRead(POOL_KEY)?.behindFence, "the last price", 3_000);
  [reach, close] = [checkpoint + 5, "1"];
  const before = asked.length;
  await chart.replace();
  const confirmed = new Set<string | null>();
  const look = () => { if (chartPriceRead(POOL_KEY) && !chartPriceRead(POOL_KEY)!.behindFence) confirmed.add(shownPrice()); };
  await waitFor(() => { look(); return asked.length > before && drawnRead(chart.container) === reach; }, "the older candles", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  look();
  assert.deepEqual([...confirmed].filter(price => price === "1"), []);
});

for (const [answer, after] of [["refused", "60"], ["refused", null], ["empty", null]] as const) test(`a pool chart does not repeat a press's read that was ${answer}${after ? " for a minute" : ""}, even at the stream's first fence`, async t => {
  const listener = streamed(t);
  const { checkpoint } = CANDLES.provenance;
  const { asked, reply } = reads15m(() => answer === "empty"
    ? Response.json({ ...page15m(checkpoint), candles: [] })
    : Response.json({ error: { code: "rate_limited" } }, { status: 429, ...after && { headers: { "retry-after": after } } }));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000, before: async (client) => {
    void client.prefetchQuery({ ...poolCandlesQuery(POOL_KEY, opening15m), retry: false });
    await settleQueries(client);
    assert.equal(asked.length, 1);
  } });
  await act(async () => listener().fence!(POOL_KEY, checkpoint, { lastEvent: checkpoint }));
  await act(async () => { await settleQueries(chart.client); });
  assert.equal(asked.length, 1);
});

for (const first of ["curve", "pool"] as const) test(`a graduated coin's first view ${first === "curve" ? "waits for its pool when the curve answers first" : "draws its pool without waiting for the curve"}`, async t => {
  streamed(t);
  const { curve_pool_key: curveKey, venue_pool_key: venueKey, cursor, timestamp_ms: graduatedAt } = (CANDLES as unknown as { migration: { curve_pool_key: string; venue_pool_key: string; cursor: string; timestamp_ms: number } }).migration;
  const gate = Promise.withResolvers<void>();
  let answered = 0;
  const chart = await mount(t, async (path, url) => {
    if (!path.endsWith("/candles") || url.searchParams.get("interval") !== "15m") return Response.json({}, { status: 404 });
    const curve = path.includes("/blast_curve/");
    if (curve !== (first === "curve")) await gate.promise;
    answered += 1;
    const [candle] = page15m(curve ? 100 : 105, curve ? "1" : "2").candles;
    return Response.json({ ...page15m(105), migration: CANDLES.migration, candles: [{ ...candle, bucket_start: candleBucketStart("15m", curve ? graduatedAt - 1 : AT) }] });
  }, { kind: "coin", wait: false, initialControls: opening15m, coinSource: { venuePoolKey: venueKey, migration: { cursor, timestampMs: graduatedAt, curvePoolKey: curveKey, venuePoolKey: venueKey } } });
  await waitFor(() => answered === 1, "the first answer");
  if (first === "pool") await waitFor(() => drawnRead(chart.container, 9) === 105, "the pool's candles", 3_000);
  else {
    await act(async () => { await Promise.resolve(); });
    assert.equal(drawnRead(chart.container, 9), null, "the curve alone would end the chart at graduation");
  }
  await act(async () => gate.resolve());
  // Graduation fell in the pool's first 15 minutes, so that candle holds the volume of both.
  await waitFor(() => drawnRead(chart.container, 9) === 205, "both", 3_000);
});

for (const tracked of [true, false]) test(`a first view whose curve is the first to tell of its graduation ${tracked ? "waits for the pool it names" : "draws the curve when that names no pool"}`, async t => {
  streamed(t);
  const marker = (CANDLES as unknown as { migration: { venue_pool_key: string; timestamp_ms: number } }).migration;
  const gate = Promise.withResolvers<void>();
  const asked: string[] = [];
  const chart = await mount(t, async (path, url) => {
    if (!path.endsWith("/candles") || url.searchParams.get("interval") !== "15m") return Response.json({}, { status: 404 });
    const curve = path.includes("/blast_curve/");
    asked.push(curve ? "curve" : "pool");
    if (!curve) await gate.promise;
    const [candle] = page15m(curve ? 100 : 105, curve ? "1" : "2").candles;
    return Response.json({ ...page15m(105), migration: { ...marker, venue_pool_key: tracked ? marker.venue_pool_key : null }, candles: [{ ...candle, bucket_start: candleBucketStart("15m", curve ? marker.timestamp_ms - 1 : AT) }] });
  }, { kind: "coin", wait: false, initialControls: opening15m });
  if (tracked) {
    await waitFor(() => asked.includes("pool"), "the pool's read", 3_000);
    await act(async () => { await Promise.resolve(); });
    assert.equal(drawnRead(chart.container, 9), null, "the curve alone would end the chart at graduation");
    assert.doesNotMatch(chart.text(), /couldn’t load|Try again/, "it waits, nothing failed");
    await act(async () => gate.resolve());
    await waitFor(() => drawnRead(chart.container, 9) === 205, "both", 3_000);
  } else await waitFor(() => drawnRead(chart.container, 9) === 100, "the curve", 3_000);
});

test("a candle size refused under the pointer is not asked for again by its press, though coarser candles are drawn from those held", async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  streamed(t);
  const sizes: string[] = [];
  const chart = await mount(t, (path, url) => {
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as CandleInterval;
    sizes.push(interval);
    if (interval === "4h") return Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "retry-after": "60" } });
    return Response.json({ ...page15m(CANDLES.provenance.checkpoint), interval, candles: Array.from({ length: 12 }, (_, i) => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start: candleBucketStart(interval, AT) - (11 - i) * 3_600_000, interval })) });
  }, { initialControls: { range: "all", interval: "1h" }, wait: false, gcTime: 60_000, retry: false });
  const plot = () => chart.container.querySelector<HTMLElement>("[data-kline-plot]");
  await waitFor(plot, "the hours", 3_000);
  const button = [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "4h")!;
  await act(async () => { button.dispatchEvent(Object.assign(new window.MouseEvent("pointerover", { bubbles: true }), { pointerType: "mouse" })); });
  const asked = () => sizes.filter((size) => size === "4h").length;
  await waitFor(() => asked() === 1, "the early read");
  await act(async () => { await settleQueries(chart.client); });
  await act(async () => button.click());
  await waitFor(() => plot() && init(plot()!)!.getPeriod()?.span === 4, "four-hour candles made from the hours", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  assert.equal(asked(), 1);
});

test("a candle size picked while the edge's candles are drawn never names a price from before them", async t => {
  const saved = window.location.href;
  t.after(() => { window.history.replaceState(null, "", saved); window.localStorage.removeItem("blast.coin-chart.controls"); });
  const listener = streamed(t);
  const fives: string[] = [];
  const chart = await mount(t, (path, url) => {
    const interval = url.searchParams.get("interval") as CandleInterval;
    if (path !== CANDLE_PATH || (interval !== "15m" && interval !== "5m")) return Response.json({}, { status: 404 });
    if (interval === "15m") return url.searchParams.has("opening") ? edgeCopy(page15m(105, "2", AT - 6_000)) : new Promise<Response>(() => {});
    fives.push(url.searchParams.get("at") ?? "any");
    const { candles, ...older } = page15m(100, "1", AT - 9_000);
    return Response.json({ ...older, interval, candles: [{ ...candles[0], interval, bucket_start: candleBucketStart(interval, AT) }] });
  }, { initialControls: opening15m, wait: false, gcTime: 60_000 });
  await waitFor(() => drawnRead(chart.container) === 105, "the edge's candles", 3_000);
  await act(async () => [...chart.container.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "5m")!.click());
  await waitFor(() => drawnRead(chart.container) === 100, "the size's own candles, though older", 3_000);
  assert.deepEqual([...new Set(fives)], ["any", "105"], "it asks for the trades the edge knew of");
  assert.equal(shownPrice(), null);
  const answers = fives.length;
  const prices = new Set<string | null>();
  await act(async () => { listener().state!("paused"); listener().state!("connecting"); });
  await waitFor(() => { prices.add(shownPrice()); return fives.length > answers; }, "the stream's next read", 3_000);
  await act(async () => { await settleQueries(chart.client); });
  prices.add(shownPrice());
  assert.deepEqual([...prices], [null], "nor does a later answer that is still behind");
  await waitFor(() => /Reconnecting/.test(chart.text()), "the notice that they wait", 3_000);
});

test("the edge's candles say in view that they wait, once their replacement takes long", async t => {
  streamed(t);
  const pass = heldWaits(t);
  const { reply } = reads15m((url) => url.searchParams.has("opening") ? edgeCopy(page15m(100, "1", AT - 60_000)) : new Promise<Response>(() => {}));
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000 });
  await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
  await pass(799);
  assert.doesNotMatch(chart.text(), /Reconnecting/);
  await pass(1);
  assert.match(chart.text(), /Reconnecting/);
  assert.equal(drawnRead(chart.container), 100, "the candles stay");
});

test("an answer the stream dropped with the tab hidden does not let the edge's candles outlive five minutes", async t => {
  const listener = streamed(t);
  const pass = heldWaits(t);
  const gate = Promise.withResolvers<void>();
  const { asked, reply } = reads15m(async (url) => {
    if (url.searchParams.has("opening")) return edgeCopy(page15m(100, "1", AT - 298_000));
    if (asked.length > 2) return new Promise<Response>(() => {});
    await gate.promise;
    return Response.json(page15m(105, "2"));
  });
  const chart = await mount(t, reply, { initialControls: opening15m, wait: false, gcTime: 60_000 });
  await waitFor(() => drawnRead(chart.container) === 100, "the old candles");
  const hidden = t.mock.getter(document, "visibilityState", () => "hidden");
  await act(async () => { listener().pool!(POOL_KEY, "paused"); gate.resolve(); await settleQueries(chart.client); });
  hidden.mock.restore();
  assert.equal(drawnRead(chart.container), 100, "the answer was dropped");
  await pass(2_000);
  assert.equal(drawnRead(chart.container), null);
});

// Listed coins had every live trade and no Live view.
for (const kind of ["legacy", "pool"] as const) test(`a ${kind === "legacy" ? "listed coin" : "sale's pool"} chart has Live, drawn from the pool's own trades`, async (t) => {
  const trades = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
  const provenance = (body: { provenance: object }) => ({ ...body.provenance, observed_ms: AT, lag_ms: 400 });
  const asked: string[] = [];
  const chart = await mount(t, (path, url) => path === CANDLE_PATH ? (asked.push(url.search), Response.json({ ...CANDLES, migration: null, provenance: provenance(CANDLES) }))
    : path === CANDLE_PATH.replace("candles", "trades") ? Response.json({ ...trades, provenance: provenance(trades) })
      : Response.json({}, { status: 404 }), { kind, initialControls: { range: "live", interval: "1s" } });
  await waitFor(() => chart.container.querySelector("[data-kline-plot]") !== null, "Live's plot", 3_000);
  assert.ok(chart.asked.includes(CANDLE_PATH.replace("candles", "trades")));
  assert.ok(asked.every((search) => search.startsWith("?interval=1d&")), "no candle read beside it but the days behind the all-time high");
  assert.match(chart.container.innerHTML, /Chart range: Live, the latest trades/);
});

// This fails if going back to Live reads the trades again while none landed.
test("Live is read once for a chart that leaves it and comes back to it", async (t) => {
  t.after(() => window.localStorage.removeItem("blast.coin-chart.controls"));
  t.after(() => window.history.replaceState(null, "", window.location.pathname));
  const trades = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
  const provenance = { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 };
  const { checkpoint } = CANDLES.provenance;
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener, pools }: MarketStreamRequest) => {
    if (listener.frame) queueMicrotask(() => { for (const pool of pools) { listener.pool?.(pool, "live"); listener.fence?.(pool, checkpoint, { lastEvent: checkpoint }); } });
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  // Live's own read is the longest list of trades; the others beside it look up the newest one.
  let reads = 0;
  const countLive = (url: URL) => { if (url.searchParams.get("limit") === "200") reads++; };
  const chart = await mount(t, (path, url) => path === CANDLE_PATH ? Response.json({ ...CANDLES, interval: url.searchParams.get("interval"), migration: null, provenance })
    : path.endsWith("/trades") ? (countLive(url), Response.json({ ...trades, provenance })) : Response.json({}, { status: 404 }), { kind: "legacy", onCoinPage: true, gcTime: 60_000 });
  const press = async (name: string) => {
    await act(async () => chart.container.querySelector<HTMLButtonElement>("[data-interval-menu]")!.click());
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button"))
      .find(one => one.textContent === (name === "Live" ? "1s" : name));
    assert.ok(button, name);
    await act(async () => button.click());
    await waitFor(() => chart.container.querySelector("[data-kline-plot]"), `the plot after ${name}`, 3_000);
    await act(async () => settleQueries(chart.client));
  };
  assert.equal(reads, 0, "a chart that opens on history has no use for them");
  await press("Live");
  assert.equal(reads, 1);
  await press("5m");
  await press("Live");
  assert.equal(reads, 1);
});

const TRADES = JSON.parse(readFileSync(
  new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8",
)) as { provenance: object; trades: { venue_swap: object }[] };
const FIRST_VISITS = {
  "a busy pool stays on one-second candles": { count: 200, everyMs: 60_000, size: "second" },
  "a quiet pool opens on its history": { count: 30, everyMs: 60_000, size: "minute" },
  "a pool whose 200 newest trades took over a day opens on its history": { count: 200, everyMs: 450_000, size: "minute" },
  "a pool launched today stays on one-second candles, quiet or not": { count: 3, everyMs: 60_000, size: "second", launchedMs: AT - 3_600_000 },
  "a pool whose trades cannot be read opens on its history": { count: null, everyMs: 0, size: "minute" },
  "the viewer's last pick wins over a busy pool": { count: 200, everyMs: 60_000, size: "minute", saved: "range=all" },
} as const satisfies Record<string, { count: number | null; everyMs: number; size: string; launchedMs?: number; saved?: string }>;
for (const [name, visit] of Object.entries(FIRST_VISITS)) test(`on a first visit ${name}`, async (t) => {
  const { count, everyMs, size, launchedMs, saved }: { count: number | null; everyMs: number; size: string; launchedMs?: number; saved?: string } = visit;
  if (saved) window.localStorage.setItem("blast.coin-chart.controls", saved);
  t.after(() => window.localStorage.removeItem("blast.coin-chart.controls"));
  const provenance = { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 };
  const trades = Array.from({ length: count ?? 0 }, (_, index) => ({ ...TRADES.trades[0]!, cursor: `${30 - Math.floor(index / 100)}:${99 - index % 100}:0:0`, checkpoint: 30 - Math.floor(index / 100), timestamp_ms: AT - 1_000 - index * everyMs, pool_key: POOL_KEY }));
  const interval = "15m", step = 900_000;
  const history = { ...CANDLES, migration: null, interval, provenance, candles: Array.from({ length: 40 }, (_, index) => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, interval, bucket_start: Math.floor(AT / step) * step - (39 - index) * step })) };
  const sizes = new Set<string>();
  const chart = await mount(t, (path, url) => {
    if (path.endsWith("/trades")) return count === null ? Response.json({}, { status: 503 }) : Response.json({ provenance, trades });
    if (path !== CANDLE_PATH) return Response.json({}, { status: 404 });
    return Response.json(url.searchParams.get("interval") === "1s" ? { ...history, interval: "1s", candles: [] } : history);
  }, { initialControls: { range: "all", interval }, retry: false, tryLive: { launchedMs } });
  const drawn = () => {
    const plot = chart.container.querySelector<HTMLElement>("[data-kline-plot]");
    const type = plot && init(plot)!.getDataList().length ? init(plot)!.getPeriod()!.type : null;
    if (type) sizes.add(type);
    return type;
  };
  await waitFor(() => drawn() === size, `${size} candles`, 8_000);
  assert.deepEqual([...sizes], [size], "no other size was drawn first");
  assert.equal(window.location.search, "", "an automatic size stays out of the link");
  assert.equal(window.localStorage.getItem("blast.coin-chart.controls"), saved ?? null, "and is not remembered as the viewer's pick");
});

test("1 second candles pressed while the chart still decides are the viewer's pick, also on a quiet pool", async (t) => {
  t.after(() => window.history.replaceState(null, "", window.location.pathname));
  t.after(() => window.localStorage.removeItem("blast.coin-chart.controls"));
  const provenance = { ...CANDLES.provenance, observed_ms: AT, lag_ms: 400 };
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const chart = await mount(t, async (path, url) => {
    if (path === CANDLE_PATH) return Response.json({ ...CANDLES, migration: null, interval: url.searchParams.get("interval"), provenance, candles: [] });
    if (!path.endsWith("/trades")) return Response.json({}, { status: 404 });
    await held;
    return Response.json({ provenance, trades: [{ ...TRADES.trades[0]!, cursor: "30:1:0:0", checkpoint: 30, timestamp_ms: AT - 1_000, pool_key: POOL_KEY }] });
  }, { initialControls: { range: "all", interval: "15m" }, wait: false, kind: "legacy", onCoinPage: true, tryLive: {} });
  const second = () => [...document.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "1s")!;
  await act(async () => chart.container.querySelector<HTMLButtonElement>("[data-interval-menu]")!.click());
  await waitFor(second, "the sizes", 3_000);
  await act(async () => second().click());
  await act(async () => answer());
  await waitFor(() => chart.container.querySelector("[data-kline-plot]"), "the candles", 4_000);
  assert.equal(init(chart.container.querySelector<HTMLElement>("[data-kline-plot]")!)!.getPeriod()!.type, "second");
  assert.match(window.localStorage.getItem("blast.coin-chart.controls") ?? "", /seconds=1s/);
});
