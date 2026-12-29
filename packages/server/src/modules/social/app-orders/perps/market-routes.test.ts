import assert from "node:assert/strict";
import test from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { appPerpCandlesSchema, appPerpLinesSchema, appPerpLiveSchema, appPerpMarketAnswerSchema, appPerpMarketsSchema } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { AftermathReadError, type ApiCandle } from "./aftermath/api.ts";
import { LISTED_MARKETS, Position, POSITION_KEY, WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { countOpenPositions } from "./aftermath/open-positions.ts";
import { createPerpsMarketRoutes, type PerpsMarketRoutes } from "./market-routes.ts";
import { createPerpsMarkets, type PerpsMarketsDependencies, type PerpsMarketSettings } from "./markets.ts";
import { MARKETS } from "./parchment/contracts.ts";
import type { MarketFacts } from "./parchment/venue.ts";

const NOW = 1_798_415_066_160;
const MINUTE = 60_000;
const [FIRST, SECOND] = LISTED_MARKETS as readonly [string, string];
const PUMP = MARKETS.find(({ symbol }) => symbol === "PUMP")!;
const STOCK = MARKETS.find(({ category }) => category === "stock")!;
const ref = { objectId: FIRST, initialSharedVersion: "7" };
const feed = { price: WAD / 2n, average: WAD / 2n, atMs: NOW - 1_000, goodForMs: 15_000 };
const market = (marketId: string, change: Partial<MarketOnChain> = {}): MarketOnChain => ({
  marketId, symbol: "PUMP", name: "Pump", refs: { clearingHouse: ref, price: ref }, paused: 0, lot: 10_000n, tick: 10_000n, bestBid: 499_000_000n, bestAsk: 503_000_000n,
  initialRatio: WAD / 15n + 1n, maintenanceRatio: WAD / 30n, takerFee: 45n * WAD / 100_000n, makerFee: 0n, leastOrderUsd: WAD, openInterest: 100n * WAD, mostOpenInterest: 1_000n * WAD,
  openInterestThreshold: WAD, mostShareOfOpenInterest: WAD, funding: { long: 0n, short: 0n, updatedAtMs: NOW - 10, premium: -WAD / 1_000n, everyMs: 3_600_000, periodMs: 86_400_000 }, spread: 0n, index: feed, money: { ...feed, price: WAD }, ...change,
});
const facts: MarketFacts = {
  market: PUMP, name: PUMP.name, category: "crypto", priceWad: 3_403_430_000_000_000n, priceAtMs: NOW, stale: false, change24hBps: 10, volume24h: 99_500_000n, openInterest: 49_750_000n, longOpenInterest: 0n, longsCount: 0, shortsCount: 1,
  minLeverage: 50, maxLeverage: 600, minMargin: 900_000n, minSize: 45_000_000n, mostNew: { long: 5_000_000_000n, short: 0n }, closeFeePpm: 40n, winFeeBps: 300n, status: "open", closesAtMs: null,
};
const candle = (timestamp: number, close: number): ApiCandle => ({ timestamp, open: 0.5, high: 0.6, low: 0.4, close, volume: 12.345 });
const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, json: (body: unknown) => Response.json(body) } as SocialRequestContext) } as unknown as SocialRouteKit;
const on: PerpsMarketSettings = { aftermathOpen: true, parchmentOpen: true, maxLeverage: null };

function world({ settings = on, ...change }: Partial<Omit<PerpsMarketsDependencies, "settings">> & Readonly<{ settings?: PerpsMarketSettings }> = {}) {
  let ms = NOW;
  const markets = createPerpsMarkets({
    state: { markets: async () => [market(FIRST), market(SECOND, { symbol: "BP", maintenanceRatio: WAD / 40n })] },
    api: {
      dayStats: async () => new Map([[FIRST, { volumeUsd: 410_000.123, priceChangePercentage: -0.0088 }]]), pictures: async () => new Map([[FIRST, "https://example.test/pump.svg"]]),
      candles: async (_id, _resolution, from, to) => [candle(from, 0.51), candle(to - (to % MINUTE), 0.52)],
    },
    openPositions: async (id) => { if (id === SECOND) throw new Error("away"); return { longs: 141, shorts: 25 }; },
    parchment: { markets: async () => [facts, { ...facts, market: STOCK, category: "stock" }], candles: async () => [] },
    settings: () => settings, now: () => ms, ...change,
  });
  const routes = createPerpsMarketRoutes({ kit, markets: () => markets, readMs: () => ({ coin: 1_000, list: 5_000 }) });
  const get = async (route: keyof PerpsMarketRoutes, path = "") => (await (routes[route] as unknown as (request: Request) => Promise<Response>)(new Request(`https://blast.fun/api/social/app/perps/markets${path}`))).json();
  /** What was read in the background is there from the next list on. */
  const list = async () => {
    await get("list");
    await new Promise((resolve) => setImmediate(resolve));
    ms += 1_000;
    await get("list");
    await new Promise((resolve) => setImmediate(resolve));
    return appPerpMarketsSchema.parse(await get("list"));
  };
  return { get, list, later: (by: number) => { ms += by; } };
}

test("the list has both venues, coins only, with what Aftermath's service knows", async () => {
  const { markets, missing_venues: missing } = await world().list();
  assert.deepEqual([markets.map(({ venue, symbol }) => `${venue} ${symbol}`), missing], [["aftermath PUMP", "aftermath BP", "parchment PUMP"], []]);
  const [first, second, other] = markets;
  assert.deepEqual([first!.price_usd, first!.mark_price_usd, first!.change_24h_bps, first!.volume_24h_usd, first!.open_interest_usd], ["0.501", "0.5", -88, "410000.12", "50.00"]);
  assert.deepEqual([first!.longs_share_bps, first!.longs_count, first!.shorts_count, first!.max_leverage, first!.min_size_usd, first!.venue_fee_bps, first!.funding_bps_hour], [8494, 141, 25, 15, "1.00", "4.5", "-0.8333"]);
  assert.deepEqual([first!.maintenance_bps, second!.maintenance_bps, other!.maintenance_bps], ["333.33333333333333", "250", null]);
  assert.deepEqual([first!.max_size_usd, other!.max_size_usd], [{ long: "450.00", short: "450.00" }, { long: "5000.00", short: "0.00" }]);
  assert.deepEqual([second!.longs_count, second!.change_24h_bps, second!.logo_url, second!.can_open], [null, null, null, true]);
  assert.deepEqual([other!.price_usd, other!.mark_price_usd, other!.logo_url, other!.min_leverage, other!.min_size_usd, other!.venue_fee_bps, other!.can_increase], ["0.00340343", null, first!.logo_url, 50, "45.00", "300", false]);
});

test("a venue that is away is named, and the other one still answers", async () => {
  const away = async () => { throw new AftermathReadError("away"); };
  const service = world({ api: { dayStats: away, pictures: away, candles: away } });
  assert.equal((await service.list()).markets[0]!.volume_24h_usd, null);
  assert.deepEqual((await world({ state: { markets: away } }).list()).missing_venues, ["aftermath"]);
  const without = await world({ parchment: { markets: away, candles: away } }).list();
  assert.deepEqual([without.markets.length, without.missing_venues], [2, ["parchment"]]);
  await assert.rejects(world({ state: { markets: away } }).get("market", `/aftermath:${FIRST}`), { code: "service_unavailable" });
});

test("a market says why it can't be opened, and what still works there", async () => {
  const first = async (change: Partial<MarketOnChain>, settings = on) => (await world({ settings, state: { markets: async () => [market(FIRST, change)] } }).list()).markets;
  const said = async (...ask: Parameters<typeof first>) => { const [found] = await first(...ask); return [found!.refusal?.code, found!.can_open, found!.can_close]; };
  assert.deepEqual(await said({}), [undefined, true, true]);
  assert.deepEqual(await said({}, { ...on, aftermathOpen: false }), ["perps_off", false, true]);
  assert.deepEqual(await said({ paused: 1 }), ["market_closed", false, false]);
  assert.deepEqual(await said({ openInterest: 1_000n * WAD }), ["market_full", false, true]);
  assert.deepEqual(await said({ index: { ...feed, atMs: NOW - 60_000 } }), ["price_stale", false, true]);
  const [low, high] = await first({}, { ...on, maxLeverage: 10 });
  assert.deepEqual([low!.max_leverage, low!.can_open, high!.max_leverage, high!.refusal?.code, high!.can_close], [10, true, 50, "perps_leverage", true]);
});

test("the live answer has only the candles that changed, and says when some are missing", async () => {
  const { get, later } = world();
  const path = `/aftermath%3A${FIRST}/live?interval=1m`;
  const start = NOW - (NOW % MINUTE);
  const all = appPerpLiveSchema.parse(await get("live", path));
  assert.deepEqual([all.candles.length, all.newest, all.gap, all.market.symbol], [2, String(start), false, "PUMP"]);
  assert.deepEqual(all.candles[1], { bucket_start: start, open: "0.5", high: "0.6", low: "0.4", close: "0.52", volume_usd: "12.35" });
  const more = appPerpLiveSchema.parse(await get("live", `${path}&after=${start}`));
  assert.deepEqual([more.candles.map(({ bucket_start }) => bucket_start), more.gap], [[start], false]);
  later(90 * MINUTE);
  assert.equal(appPerpLiveSchema.parse(await get("live", `${path}&after=${start}`)).gap, true);
});

test("the price still moves while the candles can't be read", async () => {
  const away = async () => { throw new AftermathReadError("away"); };
  const { get } = world({ api: { dayStats: away, pictures: away, candles: away } });
  const live = appPerpLiveSchema.parse(await get("live", `/aftermath:${FIRST}/live?after=${NOW}`));
  assert.deepEqual([live.candles, live.newest, live.gap, live.market.price_usd], [[], String(NOW), false, "0.501"]);
});

test("everybody shares one chart, whatever part they ask for", async () => {
  const asked: number[] = [];
  const { get } = world({ api: { dayStats: async () => new Map(), pictures: async () => new Map(), candles: async (_id, _resolution, from, to) => { asked.push((to - from) / MINUTE); return [candle(from, 0.5), candle(to - (to % MINUTE), 0.6)]; } } });
  const path = `/aftermath:${FIRST}/candles?interval=1m`;
  const [long, short] = await Promise.all([get("candles", path), get("candles", `${path}&limit=1`)]);
  assert.deepEqual([appPerpCandlesSchema.parse(long).candles.length, appPerpCandlesSchema.parse(short).candles[0]!.close], [2, "0.6"]);
  assert.deepEqual(asked.map(Math.floor), [499]);
});

test("a small line keeps the last price through a quiet time, and a market that can't be read has none", async () => {
  const step = 15 * MINUTE;
  const end = NOW - (NOW % step);
  const { get } = world({
    api: { dayStats: async () => new Map(), pictures: async () => new Map(), candles: async (id) => { if (id !== FIRST) throw new AftermathReadError("away"); return [candle(end - 120 * step, 0.4), candle(end - step, 0.5)]; } },
    parchment: { markets: async () => [], candles: async () => [{ timeMs: end, openWad: WAD, highWad: WAD, lowWad: WAD, closeWad: WAD }] },
  });
  const { from_ms: from, lines } = appPerpLinesSchema.parse(await get("lines", "/lines"));
  const line = (key: string) => lines.find(({ market_id }) => market_id === key)!.prices_usd;
  assert.equal(from, end - 95 * step);
  assert.deepEqual([line(`aftermath:${FIRST}`)!.slice(0, 2), line(`aftermath:${FIRST}`)!.slice(-3)], [["0.4", "0.4"], ["0.4", "0.5", "0.5"]]);
  assert.equal(line(`aftermath:${SECOND}`), null);
  assert.deepEqual(line(`parchment:${PUMP.objectId}`)!.slice(-2), [null, "1"]);
});

test("a market outside of the app's list never reaches a venue, and nothing answers while perps are off", async () => {
  const { get } = world();
  for (const id of [`aftermath:0x${"bb".repeat(32)}`, `parchment:${STOCK.objectId}`]) await assert.rejects(get("candles", `/${id}/candles`), { code: "not_found" });
  await assert.rejects(get("candles", `/aftermath:${FIRST}/candles?limit=501`), { code: "invalid_parameter" });
  await assert.rejects(get("live", `/aftermath:${FIRST}/live?after=5`), { code: "invalid_parameter" });
  assert.equal(appPerpMarketAnswerSchema.parse(await get("market", `/aftermath:${FIRST}`)).next_read_ms, 1_000);
  const off = createPerpsMarketRoutes({ kit, markets: () => null, readMs: () => ({ coin: 1_000, list: 5_000 }) });
  await assert.rejects((off.list as unknown as (request: Request) => Promise<Response>)(new Request("https://blast.fun/api/social/app/perps/markets")), { code: "service_unavailable" });
});

test("open positions are counted over every page, without the empty ones", async () => {
  const field = (base: bigint, type = POSITION_KEY) => ({
    name: { type },
    value: { bcs: Position.serialize({ collateral: 0n, base_asset_amount: base, quote_asset_notional_amount: 0n, cum_funding_rate_long: 0n, cum_funding_rate_short: 0n, asks_quantity: 0n, bids_quantity: 0n, pending_orders: 0, initial_margin_ratio: 0n }).toBytes() },
  });
  const pages = [[field(5n), field(0n), field(-1n)], [field(-2n), field(9n, "0x1::other::Key"), field(7n), field(-3n)]];
  const client = { core: { listDynamicFields: async ({ cursor }: { cursor: string | null }) => ({ dynamicFields: pages[Number(cursor ?? 0)], hasNextPage: cursor === null, cursor: "1" }) } } as unknown as ClientWithCoreApi;
  assert.deepEqual(await countOpenPositions(client, FIRST), { longs: 2, shorts: 3 });
});
