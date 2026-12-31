import assert from "node:assert/strict";
import test from "node:test";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { DEFAULT_CHART_CONTROLS } from "#web/components/launchpad/chart/chart-model.ts";
import { MarketStreamHub, type MarketStreamRequest } from "#web/components/launchpad/market-stream-hub.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { rangeMove } from "../../../../test/fixtures/social/range-tiles.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { document, window } = dom;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { chartPriceRead } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
const { coinPageQuery, coinsByIdsQuery } = await import("#web/components/social/coin-home/home-client.ts");
const { OpeningPoolChart } = await import("#web/components/social/coins/OpeningPoolChart.tsx");
const { PoolChart } = await import("#web/components/social/coins/PoolChart.tsx");
const { earlyCandlesKey, readPoolCandles } = await import("#web/components/social/coins/pool-candles.ts");
const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
const { coinOpensQuery } = await import("#web/components/social/prices/use-coin-returns.ts");
const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");

const coin = indexedPoolCoin(listedType("OLDIE"))!;
const AT = Date.now();
/** A close that is `usd` with the quote coin at $1. */
const close = (usd: number) => (usd * 10 ** (coin.quote.decimals - coin.decimals)).toFixed(18);
const candles = (checkpoint: number, usd: number, interval: CandleInterval) => ({
  provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint, timestamp_ms: AT, observed_ms: AT, lag_ms: 0 }, interval, migration: null,
  candles: [{ bucket_start: candleBucketStart(interval, AT), interval, open: close(usd), high: close(usd), low: close(usd), close: close(usd), volume_quote: "1000000000", volume_meme: "1000000000", volume_usd: null, buys: 1, sells: 0, trades: 1 }],
});

// This fails if candles drawn before the page answers, or older history afterwards, make the page's old move newer than the tiles' own.
test("a pressed coin's 1D tile keeps the tiles' newer day until a newer price is confirmed", async (t) => {
  t.mock.method(Date, "now", () => AT);
  t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 1414);
  const socket = installLiveSocket();
  t.after(() => { socket.restore(); window.localStorage.clear(); });
  const requests: MarketStreamRequest[] = [];
  t.mock.method(MarketStreamHub.prototype, "subscribe", (next: MarketStreamRequest) => {
    if (next.listener.fence) requests.push(next);
    return { state: () => "connecting", ready: () => false, stop: () => {} };
  });
  const stream = () => requests.at(-1)!.listener;
  const sizes: string[] = [];
  let history: readonly [checkpoint: number, usd: number] | null = [120, 1.2];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    const interval = url.searchParams.get("interval") as CandleInterval;
    if (url.pathname.endsWith("/candles")) sizes.push(interval);
    // Every other read is still on its way.
    if (!url.pathname.endsWith("/candles") || interval === "1d" || !history) return new Promise<Response>(() => {});
    return Response.json(candles(...history, interval));
  });
  const early = await readPoolCandles(coin.poolKey, DEFAULT_CHART_CONTROLS, new AbortController().signal, null);
  history = null;

  /** The reads as the tab holds them: Home's day of +10% at 100, and the tiles' own of −5% at 110, both 150 s old. */
  const reads = () => {
    const client = createTestQueryClient({ queries: { gcTime: Infinity, retry: false } });
    const then = AT - 150_000;
    const asOf = (checkpoint: number) => ({ checkpoint, timestamp_ms: then, lag_ms: 0 });
    const price = { presale_id: null, tier: "5m", from_ms: 0, points: [], price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null };
    const rate = quotePriceType(coin.quote.coinType);
    client.setQueryData(priceQuery({ kind: "coin", id: rate, window: "1h" }).queryKey, { ...price, coin_type: rate, price_usd: "1", price_as_of_ms: AT } as never);
    client.setQueryData(coinOpensQuery(coin.coinType).queryKey, { clockMs: then, asOf: asOf(110), price: {
      ...price, coin_type: coin.coinType, price_usd: "0.95", price_as_of_ms: then, opens: { "1h": "1", "6h": "1", "24h": "1", "7d": "1", "30d": "1" },
    } } as never, { updatedAt: then });
    const row = { ...fixtureMarket(), presale_id: null, coin_type: coin.coinType, change_24h_bps: 1_000, live_inputs: { circulating_supply: "1000000000000000" } };
    for (const { queryKey } of [coinsByIdsQuery([coin.coinType], "24h", undefined, "row"), coinPageQuery({ coinType: coin.coinType })]) {
      client.setQueryData(queryKey, { coins: [row], missing: [], clock_ms: then, window: "24h", as_of: asOf(100), pool_volumes: {} } as never, { updatedAt: then });
    }
    client.setQueryData(earlyCandlesKey(coin.poolKey, DEFAULT_CHART_CONTROLS), early);
    t.after(() => client.clear());
    return client;
  };
  // A chart of history, picked before: a first visit would try 1 second candles, which this test does not serve.
  window.localStorage.setItem("blast.coin-chart.controls", "range=all");
  t.after(() => window.localStorage.removeItem("blast.coin-chart.controls"));
  let client = reads();
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const tile = () => rangeMove(container);
  const plot = () => container.querySelector("[data-kline-plot]");
  let account = 0;
  const open = async () => {
    await act(async () => root.render(withQueryClient(client, <LiveScreen key={account} enabled={false}>
      <LegacyCoinScreen {...coin} trade={null} chart={<PoolChart poolKey={coin.poolKey} symbol={coin.symbol} decimals={coin.decimals} quote={coin.quote} initialControls={DEFAULT_CHART_CONTROLS} live />} />
    </LiveScreen>)));
  };
  /** Everything the tile says from here until `settled`. */
  const says = async (settled: () => unknown, what: string) => {
    const said = new Set<string>();
    const look = () => { if (/\d%/.test(tile() ?? "")) said.add(tile()!); };
    await waitFor(() => { look(); return settled(); }, what, 5_000);
    // It stays so for a while.
    let looks = 0;
    await waitFor(() => { look(); looks += 1; return looks > 40; }, `${what}, and after it`, 5_000);
    return [...said];
  };

  await act(async () => root.render(withQueryClient(client, <OpeningPoolChart coinType={coin.coinType} waiting={<p>waiting</p>} />)));
  await waitFor(plot, "the frame's candles", 3_000);
  assert.equal(chartPriceRead(coin.poolKey), null, "the frame names no price");
  // The row above the plot gives the last candle's own change, which is no claim about the day.
  const besideCandle = container.cloneNode(true) as HTMLElement;
  const candle = besideCandle.querySelector("[data-last-known]");
  assert.ok(candle, "the last candle is marked as last known");
  candle.remove();
  assert.doesNotMatch(besideCandle.textContent, /\d%/, "nor a move");

  await open();
  assert.deepEqual(await says(() => /\d%/.test(tile() ?? ""), "the page's day"), ["1D−5.00%"]);
  assert.doesNotMatch(container.querySelector('[class*="priceChange"]:not([data-held])')?.textContent ?? "", /\d%/, "the header's time is over");

  // A trade was announced and never came, and the servers behind it answer with older history.
  history = [105, 1.1];
  const announced = "121:0:0:0";
  await act(async () => { stream().pool!(coin.poolKey, "reconnecting"); stream().fence!(coin.poolKey, 120, { lastEvent: 120, last: announced, announced }); });
  const interval = container.querySelector<HTMLButtonElement>("[data-interval-menu]");
  assert.ok(interval, "the current candle size opens the menu");
  await act(async () => interval.click());
  const other = [...document.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")].find(({ textContent }) => textContent === "1h");
  assert.ok(other, "the interval menu offers one-hour candles");
  sizes.length = 0;
  await act(async () => other.click());
  assert.deepEqual(await says(plot, "another candle size"), ["1D−5.00%"]);
  assert.ok(sizes.includes("1h"), "it read the new size");

  await act(async () => root.render(null));
  await open();
  assert.deepEqual(await says(plot, "the coin opened again"), ["1D−5.00%"]);

  account += 1;
  client = reads();
  await open();
  assert.deepEqual(await says(plot, "another wallet"), ["1D−5.00%"]);
  const shown = chartPriceRead(coin.poolKey);
  assert.ok(!shown?.price || shown.behindFence === true, "no price is confirmed");

  history = [121, 1.05];
  await act(async () => { stream().pool!(coin.poolKey, "live"); stream().fence!(coin.poolKey, 121, { lastEvent: 121, last: announced, priced: announced }); });
  await waitFor(() => tile() === "1D+5.00%", "the confirmed close's day", 5_000);
});
