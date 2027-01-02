import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";

import type { ComponentProps } from "react";

import { candleBucketStart, candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";

import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { document } = dom;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { coinPageQuery } = await import("#web/components/social/coin-home/home-client.ts");
const { chartPriceRead } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { DEFAULT_CHART_CONTROLS, LIVE_CHART_CONTROLS, saleOpeningControls } = await import("#web/components/launchpad/chart/chart-model.ts");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
const { EARLY_CANDLES_MS, earlyCandlesKey, leavePool, POOL_REFRESH_MS, poolCandlesKey, poolCandlesQuery, readPoolCandles, warmPoolCandles } = await import("./pool-candles.ts");
const { OpeningPoolChart } = await import("./OpeningPoolChart.tsx");
const { init } = await import("klinecharts");
const { LAST_TRADE_WAIT_MS } = await import("#web/components/launchpad/chart/last-trade-wait.ts");
const { saveChartControls } = await import("#web/components/launchpad/chart/chart-preferences.ts");
const { readPressedCandles } = await import("#web/components/social/bonding/pressed-coin-candles.ts");

const CANDLES = JSON.parse(readFileSync(
  new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-cetus.json", import.meta.url), "utf8",
)) as { provenance: { checkpoint: number; timestamp_ms: number }; candles: { close: string }[] };
const NOW = CANDLES.provenance.timestamp_ms + 400;
const coin = trackedPoolCoins()[0]!;
const SALE_POOL = `bluefin:0x${"d".repeat(64)}`;

/** Signed in: whom the viewer follows is a read the page makes, not the frame. */
const VIEWER = { status: "ready", account: { account_id: "kai", callsign: "kai", wallets: [] } } as unknown as ComponentProps<typeof SocialAccountContext>["value"];
const STEP = 15 * 60_000;
/** Twelve candles whose last trade the chain saw `ageMs` ago, `behind` checkpoints before the fixture's. */
const answer = (ageMs: number, behind = 0) => ({ ...CANDLES, migration: null, interval: "15m", provenance: { ...CANDLES.provenance, checkpoint: CANDLES.provenance.checkpoint - behind, timestamp_ms: NOW - ageMs, observed_ms: NOW - ageMs + 400, lag_ms: 400 },
  candles: Array.from({ length: 12 }, (_, index) => ({ ...CANDLES.candles[0], open: CANDLES.candles[0]!.close, bucket_start: Math.floor(NOW / STEP) * STEP - (11 - index) * STEP, interval: "15m" })) });

/** The pool's newest trades, one every ten seconds up to now. */
function tape(count: number): ChartPoolRead {
  const candles = Array.from({ length: count }, (_, index) => ({ bucketStart: Math.floor((NOW - (count - index) * 10_000) / 1_000) * 1_000, open: "0.1", high: "0.1", low: "0.1", close: "0.1", volumeQuote: 1_000_000n, volumeUsd: "1", trades: 1 }));
  const page = { poolKey: coin.poolKey, venue: "cetus", source: "venue", interval: "1s", migration: null, truncated: count === 200, candles, liveTrades: candles.map(({ bucketStart }) => ({ timestampMs: bucketStart })) };
  return { page, section: { state: count ? "available" : "empty", data: page, provenance: { checkpoint: CANDLES.provenance.checkpoint, timestampMs: NOW } } } as never;
}

/** The frame with the press's rate and figures, before any candles. */
async function frame(t: TestContext, { rate = true, figures = true, trades = 0 }: { rate?: boolean; figures?: boolean; trades?: number | null } = {}) {
  t.mock.method(Date, "now", () => NOW);
  const fetch = t.mock.method(globalThis, "fetch", async (): Promise<Response> => Response.json(answer(400)));
  const read = async (ageMs: number, behind?: number): Promise<ChartPoolRead> => {
    fetch.mock.mockImplementationOnce(async () => Response.json(answer(ageMs, behind)));
    return readPoolCandles(coin.poolKey, DEFAULT_CHART_CONTROLS, new AbortController().signal, null);
  };
  const client = createTestQueryClient({ queries: { gcTime: 60_000, staleTime: 60_000 } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  const giveRate = () => client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(coin.quote.coinType), window: "1h" }).queryKey, { price_usd: "2", price_as_of_ms: NOW } as never);
  const giveFigures = () => client.setQueryData(coinPageQuery({ coinType: coin.coinType }).queryKey, { coins: [{ ...fixtureMarket(), coin_type: coin.coinType, live_inputs: { circulating_supply: "1000000000000000000" } }] } as never);
  const giveTape = (count: number, pool: string = coin.poolKey) => client.setQueryData(poolCandlesKey(pool, LIVE_CHART_CONTROLS), tape(count));
  // Quiet, unless a test says how many trades it had: a first visit then draws the candles of its history.
  if (trades !== null) for (const pool of [coin.poolKey, SALE_POOL]) giveTape(trades, pool);
  if (rate) giveRate();
  if (figures) giveFigures();
  const give = (key: typeof poolCandlesKey | typeof earlyCandlesKey, candles: ChartPoolRead) => act(async () => {
    client.setQueryData(key(coin.poolKey, DEFAULT_CHART_CONTROLS), candles);
    await settleQueries(client);
  });
  return { client, host, root, fetch, read, give, giveTape, giveRate, giveFigures, render: () => act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}><SocialAccountContext value={VIEWER}>
    <OpeningPoolChart coinType={coin.coinType} waiting={<p>waiting</p>} />
  </SocialAccountContext></SocialViewerProvider>))) };
}
const plot = (host: HTMLElement) => host.querySelector("[data-kline-plot]");
const chainTime = (host: HTMLElement) => Number(host.querySelector("[data-timing-as-of]")?.getAttribute("data-timing-as-of"));

test("a first visit draws a busy coin's one-second candles, and nothing until its trades say whether it is busy", async (t) => {
  const { host, read, give, giveTape, render } = await frame(t, { trades: null });
  await render();
  await give(poolCandlesKey, await read(400));
  assert.equal(host.textContent, "waiting", "its history alone could be the wrong picture");
  await act(async () => { giveTape(200); });
  await waitFor(() => plot(host), "the candles", 3_000);
  assert.equal(init(plot(host) as HTMLElement)!.getPeriod()!.type, "second");
});

test("a press on a first visit asks for the newest trades and the history at once", async (t) => {
  const { client, fetch } = await frame(t, { trades: null });
  fetch.mock.resetCalls();
  await readPressedCandles(client, coin.coinType, null);
  const asked = () => fetch.mock.calls.map((call) => new URL(String((call.arguments as unknown[])[0]), "https://blast.fun"));
  await waitFor(() => asked().some(({ pathname }) => pathname.endsWith("/trades")) && asked().some(({ searchParams }) => searchParams.get("interval") === "15m"), "both reads", 3_000);
});

for (const [name, key, ageMs, drawn] of [
  ["the press's own read", poolCandlesKey, 400, true],
  ["the edge's old candles", earlyCandlesKey, 240_000, true],
  ["candles over five minutes old", earlyCandlesKey, EARLY_CANDLES_MS + 1, false],
] as const) test(`the frame of a pressed coin ${drawn ? "draws" : "does not draw"} ${name}, with no price, no read and no live stream of its own`, async (t) => {
  const socket = installLiveSocket();
  t.after(() => socket.restore());
  const joined = t.mock.method(MarketStreamHub.prototype, "subscribe", () => ({ state: () => "connecting", ready: () => false, stop: () => {} }));
  const { host, fetch, read, give, giveRate, giveFigures, render } = await frame(t, { rate: false, figures: false });
  const candles = await read(ageMs);
  const asked = fetch.mock.callCount();
  await render();
  assert.equal(host.textContent, "waiting");
  await give(key, candles);
  assert.equal(host.textContent, "waiting", "its market cap is not known yet");
  await act(async () => { giveFigures(); });
  assert.equal(host.textContent, "waiting", "nor is the dollar rate");
  await act(async () => { giveRate(); });
  if (drawn) await waitFor(() => plot(host), "the candles", 3_000);
  else assert.equal(host.textContent, "waiting");
  assert.equal(chartPriceRead(coin.poolKey), null);
  assert.deepEqual(fetch.mock.calls.slice(asked).map((call) => String((call.arguments as unknown[])[0])), []);
  assert.equal(joined.mock.callCount(), 0);
});

test("the edge's newer candles stay when the press's own read comes from a server behind", async (t) => {
  const { host, read, give, render } = await frame(t);
  const [newer, older] = [await read(20_000), await read(30_000, 5)];
  await render();
  await give(earlyCandlesKey, newer);
  await waitFor(() => plot(host), "the candles", 3_000);
  await give(poolCandlesKey, older);
  assert.equal(chainTime(host), NOW - 20_000);
});

test("old candles say in view that they wait, and leave at five minutes with the page still away", async (t) => {
  const { host, read, give, render } = await frame(t);
  const old = await read(EARLY_CANDLES_MS - 2_500);
  await render();
  await give(earlyCandlesKey, old);
  await waitFor(() => plot(host), "the candles", 2_000);
  assert.doesNotMatch(host.textContent, /Reconnecting/);
  await waitFor(() => /Reconnecting/.test(host.textContent), "the notice", 2_000);
  assert.ok(plot(host), "the candles stay");
  await waitFor(() => host.textContent === "waiting", "no candles past five minutes", 3_000);
});

test("a frame that goes leaves the press's candle read running for the page", async (t) => {
  const { client, root, fetch, render } = await frame(t);
  const signals: AbortSignal[] = [];
  fetch.mock.mockImplementation((async (_: unknown, init?: RequestInit) => { if (init?.signal) signals.push(init.signal); return new Promise<Response>(() => {}); }) as never);
  warmPoolCandles(client, coin.poolKey, DEFAULT_CHART_CONTROLS, true);
  await render();
  await waitFor(() => signals.length === 1, "the press's read");
  await act(async () => root.render(null));
  assert.equal(client.getQueryState(poolCandlesKey(coin.poolKey, DEFAULT_CHART_CONTROLS))?.fetchStatus, "fetching");
  assert.equal(signals[0]!.aborted, false);
});

test("candles the edge calls old say so as soon as on the page, though their time looks recent", async (t) => {
  const { host, read, give, render } = await frame(t);
  const old = await read(6_000);
  await render();
  await give(earlyCandlesKey, old);
  await waitFor(() => plot(host), "the candles", 2_000);
  await waitFor(() => /Reconnecting/.test(host.textContent), "the notice", 2_000);
});

// In this order: what a chart leaves behind reaches the pool's next one.
for (const behind of [false, true]) test(`a coin pressed again three seconds later ${behind ? "says soon that its candles wait, when its last chart had newer trades" : "does not call its candles late, when nothing newer was seen"}`, async (t) => {
  const { client, host, read, give, fetch, render } = await frame(t);
  const last = await read(3_000);
  await give(poolCandlesKey, last);
  if (behind) leavePool(coin.poolKey, CANDLES.provenance.checkpoint + 5, new Map());
  fetch.mock.mockImplementation(() => new Promise<Response>(() => {}));
  warmPoolCandles(client, coin.poolKey, DEFAULT_CHART_CONTROLS, true);
  const waits = t.mock.method(globalThis, "setTimeout");
  await render();
  await waitFor(() => plot(host), "the candles", 3_000);
  if (behind) {
    await waitFor(() => /Reconnecting/.test(host.textContent), "the notice", 2_000);
    return;
  }
  assert.ok(waits.mock.calls.some((call) => (call.arguments as unknown[])[1] === POOL_REFRESH_MS - 3_000), "its notice waits until they are old");
});

test("a coin pressed again keeps its last visit's candles when the press's read is from before them", async (t) => {
  const { client, host, read, give, fetch, render } = await frame(t);
  await give(poolCandlesKey, await read(20_000));
  const gate = Promise.withResolvers<Response>();
  fetch.mock.mockImplementation(() => gate.promise);
  warmPoolCandles(client, coin.poolKey, DEFAULT_CHART_CONTROLS, true);
  await render();
  await waitFor(() => plot(host), "the candles", 3_000);
  await act(async () => { gate.resolve(Response.json(answer(30_000, 5))); await settleQueries(client); });
  assert.equal(client.getQueryData<ChartPoolRead>(poolCandlesKey(coin.poolKey, DEFAULT_CHART_CONTROLS))?.section.provenance?.timestampMs, NOW - 30_000);
  assert.equal(chainTime(host), NOW - 20_000);
});

test("a coin with its own saved candle size loads that size on the press and draws only that one in the frame", async (t) => {
  const { client, host, read, give, fetch, render } = await frame(t);
  const saved = { ...DEFAULT_CHART_CONTROLS, interval: "1h" } as const;
  const listed = trackedPoolCoins()[0]!;
  t.after(() => window.localStorage.clear());
  saveChartControls(DEFAULT_CHART_CONTROLS, saved, listed.poolKey, true);
  saveChartControls(DEFAULT_CHART_CONTROLS, saved, coin.poolKey, true);
  const candles = await read(400);
  fetch.mock.resetCalls();
  await readPressedCandles(client, listed.coinType, null);
  await waitFor(() => fetch.mock.callCount() > 0, "the press's read");
  const sizes = fetch.mock.calls.map((call) => new URL(String((call.arguments as unknown[])[0]), "https://blast.fun").searchParams.get("interval")).filter(Boolean);
  assert.deepEqual([...new Set(sizes)], ["1h"]);
  await render();
  await give(poolCandlesKey, candles);
  assert.equal(host.textContent, "waiting", "the usual size is not this coin's");
  await act(async () => { client.setQueryData(poolCandlesKey(coin.poolKey, saved), candles); await settleQueries(client); });
  await waitFor(() => plot(host), "the candles", 3_000);
});

for (const pressed of [false, true]) test(`the frame opens ${pressed ? "whole on a range the viewer pressed" : "as close as the page will where an old peak flattens the candles"}`, async (t) => {
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const { client, host, fetch, render } = await frame(t);
  const controls = pressed ? { interval: "5m" as const, range: "24h" as const } : DEFAULT_CHART_CONTROLS;
  t.after(() => window.localStorage.clear());
  if (pressed) saveChartControls(DEFAULT_CHART_CONTROLS, controls, coin.poolKey);
  const base = answer(400), price = (times: number) => (Number(CANDLES.candles[0]!.close) * times).toFixed(18);
  const step = pressed ? 5 * 60_000 : STEP;
  const candles = Array.from({ length: 80 }, (_, index) => ({ ...base.candles[0], interval: controls.interval, open: price(index % 2 ? 1.04 : 1), close: price(index % 2 ? 1 : 1.04), low: price(.99), high: price(index === 4 ? 6 : 1.05), bucket_start: Math.floor(NOW / step) * step - (79 - index) * step }));
  fetch.mock.mockImplementation(async () => Response.json({ ...base, interval: controls.interval, candles }));
  client.setQueryData(poolCandlesKey(coin.poolKey, controls), await readPoolCandles(coin.poolKey, controls, new AbortController().signal, null));
  await render();
  const chart = init(await waitFor(() => host.querySelector<HTMLElement>("[data-kline-plot]"), "the candles", 3_000) as HTMLElement)!;
  await waitFor(() => chart.getDataList().length === 80, "all of them", 2_000);
  const { realFrom } = chart.getVisibleRange();
  assert.ok(pressed ? realFrom <= 0 : realFrom > 4, `from ${realFrom}`);
});

test("a saved range draws only its own candles in the frame, and at once however many trades the newest holds", async (t) => {
  const { client, host, fetch, render } = await frame(t);
  const day = { range: "24h", interval: "15m" } as const;
  t.after(() => window.localStorage.clear());
  saveChartControls(DEFAULT_CHART_CONTROLS, day, coin.poolKey, true);
  const { candles, ...rest } = answer(400);
  const old = candles.slice(0, 3).map((candle, index) => ({ ...candle, bucket_start: candle.bucket_start - (300 - index) * STEP }));
  fetch.mock.mockImplementation(async () => Response.json({ ...rest, candles: [...old, ...candles] }));
  const read = await readPoolCandles(coin.poolKey, day, new AbortController().signal, null);
  assert.ok(read.page!.candles.at(-1)!.trades > 1, "a page's chart would wait for its trade list");
  client.setQueryData(poolCandlesKey(coin.poolKey, day), read);
  // Past its limit a wait would end too, so its timer must never start.
  const waits = t.mock.method(window, "setTimeout");
  await render();
  await waitFor(() => plot(host), "the candles", 3_000);
  assert.equal(waits.mock.calls.filter((call) => (call.arguments as unknown[])[1] === LAST_TRADE_WAIT_MS).length, 0);
  assert.equal(init(plot(host) as HTMLElement)!.getDataList().length, 12);
});

const SALE = `0x${"a".repeat(64)}`;
const SALE_COIN = `0x${"0".repeat(62)}c9::moon::MOON`;
/** Old enough that its candles are wider than a listed coin's. */
const LAUNCHED = NOW - 60 * 86_400_000;
const saleControls = saleOpeningControls(LAUNCHED, NOW);
const saleRow = (supply: string, pool: object = { pool_key: SALE_POOL }) => ({ ...fixtureMarket(), coin_type: SALE_COIN, presale_id: SALE, lifecycle: "migrated", launched_ms: LAUNCHED, ...pool,
  quote: { type: coin.quote.coinType, symbol: coin.quote.symbol, decimals: coin.quote.decimals }, live_inputs: { circulating_supply: supply } });

/** A sale's candles, asked for as the press asks. */
async function saleCandles(fetch: Awaited<ReturnType<typeof frame>>["fetch"]): Promise<ChartPoolRead> {
  const { interval } = saleControls;
  const step = candleIntervalMs(interval);
  const body = answer(400);
  fetch.mock.mockImplementationOnce(async () => Response.json({ ...body, interval, candles: body.candles.map((candle, index) => ({ ...candle, interval, bucket_start: candleBucketStart(interval, NOW) - (11 - index) * step })) }));
  const read = await readPoolCandles(SALE_POOL, saleControls, new AbortController().signal, null);
  const url = new URL(String((fetch.mock.calls.at(-1)!.arguments as unknown[])[0]), "https://blast.fun");
  assert.ok(url.pathname.includes(SALE_POOL.replace(":", "/")));
  assert.equal(url.searchParams.get("interval"), interval);
  assert.notEqual(interval, DEFAULT_CHART_CONTROLS.interval);
  return read;
}
const lastClose = (host: HTMLElement) => init(plot(host) as HTMLElement)!.getDataList().at(-1)!.close;

test("a graduated sale's frame draws its own size from the row it was pressed in, on the newest supply the tab holds", async (t) => {
  const { client, root, host, fetch } = await frame(t, { figures: false });
  const page = coinPageQuery({ coinType: SALE_COIN, presaleId: SALE }).queryKey;
  client.setQueryData(page, { as_of: { timestamp_ms: NOW - 60_000, checkpoint: 1 }, coins: [saleRow("1000000000000000000")] } as never);
  client.setQueryData(queryKeys.appHome("24h"), { as_of: { timestamp_ms: NOW - 60_000, checkpoint: 2 }, columns: { new: [], graduating: [], graduated: [saleRow("2000000000000000000")] } } as never);
  const candles = await saleCandles(fetch);
  const asked = fetch.mock.callCount();
  await act(async () => root.render(withQueryClient(client, <OpeningPoolChart coinType={SALE_COIN} presaleId={SALE} waiting={<p>waiting</p>} />)));
  assert.equal(host.textContent, "waiting");
  await act(async () => { client.setQueryData(poolCandlesKey(SALE_POOL, saleControls), candles); await settleQueries(client); });
  await waitFor(() => plot(host), "the sale's candles", 3_000);
  const first = lastClose(host);
  await act(async () => { client.setQueryData(page, { as_of: { timestamp_ms: NOW, checkpoint: 3 }, coins: [saleRow("4000000000000000000")] } as never); });
  await waitFor(() => lastClose(host) !== first, "the page's newer supply", 3_000);
  assert.ok(Math.abs(lastClose(host) / first - 2) < 1e-6, "the older page answer was not the one drawn first");
  await act(async () => { client.setQueryData(queryKeys.appHome("24h"), { as_of: { timestamp_ms: NOW, checkpoint: 4 }, columns: { new: [], graduating: [], graduated: [saleRow("6000000000000000000")] } } as never); });
  await waitFor(() => Math.abs(lastClose(host) / first - 3) < 1e-6, "a list's newer supply, with the page's answer as it was", 3_000);
  assert.equal(fetch.mock.callCount(), asked, "the frame reads nothing");
});

test("a sale no list names draws once its own read, asked for by the sale, names the pool", async (t) => {
  const { client, root, host, fetch } = await frame(t, { figures: false });
  client.setQueryData(poolCandlesKey(SALE_POOL, saleControls), await saleCandles(fetch));
  await act(async () => root.render(withQueryClient(client, <OpeningPoolChart coinType={SALE_COIN} presaleId={SALE} waiting={<p>waiting</p>} />)));
  assert.equal(host.textContent, "waiting");
  const liquidity = { pool_liquidity: { chain: "sui", pool_key: SALE_POOL, usd: "1", reserves_as_of_ms: NOW } };
  await act(async () => { client.setQueryData(coinPageQuery({ coinType: SALE_COIN, presaleId: SALE }).queryKey, { as_of: { timestamp_ms: NOW, checkpoint: 1 }, coins: [saleRow("1000000000000000000", liquidity)] } as never); });
  await waitFor(() => plot(host), "the sale's candles", 3_000);
});

test("on a narrow page the picture's tools follow the page's own button", async (t) => {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query === "(max-width: 1024px)" }));
  const { CoinChartToolsOpen } = await import("#web/components/blast-ui/blocks/coin/coin-returns.ts");
  const { client, root, host, read, give } = await frame(t);
  await give(poolCandlesKey, await read(400));
  const show = (open: boolean) => act(async () => root.render(withQueryClient(client, <CoinChartToolsOpen value={open}><OpeningPoolChart coinType={coin.coinType} waiting={<p>waiting</p>} /></CoinChartToolsOpen>)));
  await show(false);
  await waitFor(() => plot(host), "the candles", 3_000);
  assert.ok(host.querySelector('[data-coin-panel="closed"]'));
  await show(true);
  assert.ok(host.querySelector('[data-coin-panel="open"]'));
  assert.ok(plot(host)!.closest("[inert]"), "nothing in the picture can be pressed");
});

test("a press whose pool is not indexed yet leaves no verdict behind, and the next press asks again", async (t) => {
  const { client, fetch } = await frame(t);
  const key = poolCandlesKey(SALE_POOL, saleControls);
  fetch.mock.mockImplementation(async () => Response.json({ error: { code: "not_found", message: "Unknown pool" } }, { status: 404 }));
  fetch.mock.resetCalls();
  warmPoolCandles(client, SALE_POOL, saleControls, true);
  await waitFor(() => fetch.mock.callCount() === 1 && client.getQueryState(key)?.status !== "error" && !client.isFetching({ queryKey: key }), "the answer to be dropped", 3_000);
  warmPoolCandles(client, SALE_POOL, saleControls, true);
  await waitFor(() => fetch.mock.callCount() === 2 && !client.isFetching({ queryKey: key }), "the next press's read", 3_000);
  // The page's own chart keeps the same answer, so that it does not ask on.
  await client.prefetchQuery({ ...poolCandlesQuery(SALE_POOL, saleControls), retry: false });
  assert.equal(client.getQueryState(key)?.status, "error");
  warmPoolCandles(client, SALE_POOL, saleControls, true);
  await waitFor(() => fetch.mock.callCount() === 4, "the read of a press after that", 3_000);
});
