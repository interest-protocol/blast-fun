import assert from "node:assert/strict";
import test from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { appPerpCandlesSchema, appPerpLinesSchema, appPerpLiveSchema, appPerpMarketAnswerSchema, appPerpMarketsSchema } from "@blast/core/modules/social/contracts/app-perps.ts";

import { createAfterResponseScheduler, createRequestWork, requestWorkSignal, runWithRequestWork } from "../../../../lib/request-work.ts";
import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { AftermathReadError, type ApiCandle } from "./aftermath/api.ts";
import { LISTED_MARKETS, Position, POSITION_KEY, WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { countOpenPositions } from "./aftermath/open-positions.ts";
import { createPerpsMarketRoutes, type PerpsMarketRoutes } from "./market-routes.ts";
import { createPerpsMarkets, type PerpsMarketsDependencies, type PerpsMarketSettings } from "./markets.ts";
import { MARKETS } from "./parchment/contracts.ts";
import type { MarketFacts } from "./parchment/market-facts.ts";
import { VENUE_WAITERS } from "./venue-limits.ts";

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
  market: PUMP, name: PUMP.name, category: "crypto", priceWad: 3_403_430_000_000_000n, priceAtMs: NOW, priceGoodUntilMs: NOW + 10_000, change24hBps: 10, volume24h: 99_500_000n, openInterest: 49_750_000n, longOpenInterest: 0n, longsCount: 0, shortsCount: 1, countedAtMs: NOW - 2_000,
  winLimit: { most: 2_445_432_162n, steps: [{ leverage: 400, times: 20 }] },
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
  return { get, list, markets, later: (by: number) => { ms += by; } };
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
  assert.deepEqual([all.candles.length, all.newest, all.gap, all.market.symbol], [2, `${start}-${NOW}`, false, "PUMP"]);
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

test("a price that gets old while the list is kept says so, and the day's change goes with it", async () => {
  let reads = 0;
  const { get, later } = world({ parchment: { markets: async () => { reads += 1; if (reads > 1) await new Promise(() => undefined); return [{ ...facts, priceGoodUntilMs: NOW + 1_000 }]; }, candles: async () => [] } });
  const pump = async () => appPerpMarketsSchema.parse(await get("list")).markets.find(({ venue }) => venue === "parchment")!;
  assert.deepEqual([(await pump()).stale, (await pump()).change_24h_bps], [false, 10]);
  later(5_000);
  const old = await pump();
  assert.deepEqual([old.stale, old.change_24h_bps, old.price_usd], [true, null, "0.00340343"]);
});

test("a market with a price of zero is missing alone", async () => {
  const { markets, missing_venues: missing } = await world({ state: { markets: async () => [market(FIRST, { index: { ...feed, price: 0n } }), market(SECOND, { symbol: "BP" })] } }).list();
  assert.deepEqual([markets.map(({ symbol }) => symbol), missing], [["BP", "PUMP"], []]);
});

test("the day's numbers go away when they are too old, and are read one at a time", async () => {
  let reads = 0;
  const { list, get, later } = world({ api: {
    dayStats: async () => { reads += 1; if (reads > 1) await new Promise(() => undefined); return new Map([[FIRST, { volumeUsd: 1, priceChangePercentage: 0.01 }]]); },
    pictures: async () => new Map(), candles: async () => [],
  } });
  assert.equal((await list()).markets[0]!.volume_24h_usd, "1.00");
  const next = async () => { later(4 * MINUTE); await get("list"); later(1_000); await get("list"); await new Promise((resolve) => setImmediate(resolve)); return appPerpMarketsSchema.parse(await get("list")).markets[0]!; };
  assert.equal((await next()).volume_24h_usd, "1.00");
  const late = await next();
  assert.deepEqual([late.volume_24h_usd, late.change_24h_bps, reads], [null, null, 2]);
});

test("the first list waits for the day's numbers, but not for long", async () => {
  const stats = new Map([[FIRST, { volumeUsd: 7, priceChangePercentage: 0.01 }]]);
  const api = (dayStats: () => Promise<typeof stats>) => ({ dayStats, pictures: async () => new Map(), candles: async () => [] });
  const first = async (dayStats: () => Promise<typeof stats>) => appPerpMarketsSchema.parse(await world({ api: api(dayStats) }).get("list")).markets[0]!.volume_24h_usd;
  assert.equal(await first(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); return stats; }), "7.00");
  assert.equal(await first(() => new Promise(() => undefined)), null);
});

test("the most a win pays is Parchment's only, and its counts say when they were made", async () => {
  const { markets } = appPerpMarketsSchema.parse(await world().get("list"));
  const other = markets.at(-1)!;
  assert.deepEqual([markets[0]!.win_limit, other.win_limit, other.longs_at_ms], [null, { usd: "2445.43", steps: [{ leverage: 400, times: 20 }] }, NOW - 2_000]);
});

test("a market with numbers that can't be is missing alone", async () => {
  const { markets } = appPerpMarketsSchema.parse(await world({ parchment: { markets: async () => [{ ...facts, maxLeverage: 1_001 }], candles: async () => [] } }).get("list"));
  assert.deepEqual(markets.map(({ venue }) => venue), ["aftermath", "aftermath"]);
});

test("a live answer after slow candles has the price as it is then", async () => {
  const slow = world({ parchment: { markets: async () => [{ ...facts, priceGoodUntilMs: NOW + 1_000 }], candles: async () => { slow.later(2_000); return []; } } });
  const { market: shown } = appPerpLiveSchema.parse(await slow.get("live", `/parchment:${PUMP.objectId}/live`));
  assert.deepEqual([shown.stale, shown.change_24h_bps], [true, null]);
});

test("a count of positions that wasn't renewed for an hour goes away", async () => {
  let counts = 0;
  const service = world({ openPositions: async () => { counts += 1; if (counts > LISTED_MARKETS.length) throw new Error("away"); return { longs: 1, shorts: 1 }; } });
  assert.equal((await service.list()).markets[0]!.longs_count, 1);
  for (let passed = 0; passed < 65; passed += 5) { service.later(5 * MINUTE); await service.list(); }
  assert.equal((await service.list()).markets[0]!.longs_count, null);
});

test("a reader who leaves doesn't end the read of the others", async () => {
  const seen: (AbortSignal | undefined)[] = [];
  const { get } = world({ state: { markets: async () => { seen.push(requestWorkSignal()); return [market(FIRST)]; } } });
  const scheduler = createAfterResponseScheduler();
  await runWithRequestWork(createRequestWork(scheduler), () => get("list"), AbortSignal.abort());
  assert.deepEqual(seen, [undefined]);
});

test("a limit of wins that makes no sense is left out, and its markets stay", async () => {
  const winLimit = { most: 1n, steps: [{ leverage: 1_001, times: 20 }] };
  const { markets } = appPerpMarketsSchema.parse(await world({ parchment: { markets: async () => [{ ...facts, winLimit }], candles: async () => [] } }).get("list"));
  assert.deepEqual([markets.at(-1)!.venue, markets.at(-1)!.win_limit], ["parchment", null]);
});

test("slow candles hold nobody for long, and are there for the next one", async () => {
  let say: (candles: ApiCandle[]) => void = () => undefined;
  const { get } = world({ api: { dayStats: async () => new Map(), pictures: async () => new Map(), candles: () => new Promise((resolve) => { say = resolve; }) } });
  const live = async () => appPerpLiveSchema.parse(await get("live", `/aftermath:${FIRST}/live`));
  const [first] = await Promise.all([live(), get("list")]);
  assert.deepEqual([first.candles, first.market.price_usd], [[], "0.501"]);
  say([candle(NOW - (NOW % MINUTE), 0.52)]);
  assert.equal((await live()).candles.length, 1);
});

test("while a venue is away, nobody asks the shared tier for its candles again", async () => {
  let asked = 0;
  const away = async () => { throw new AftermathReadError("away"); };
  const { get, later } = world({ api: { dayStats: away, pictures: away, candles: away }, shared: async (_key, load) => { asked += 1; return load(); } });
  const live = () => get("live", `/aftermath:${FIRST}/live`);
  for (let time = 0; time < 5; time += 1) await live();
  assert.equal(asked, 1);
  later(2_000);
  await live();
  assert.equal(asked, 2);
});

test("a server that is behind never takes the app's candles back", async () => {
  const at = (close: number) => world({ api: { dayStats: async () => new Map(), pictures: async () => new Map(), candles: async () => [candle(NOW - (NOW % MINUTE), close)] } });
  const [behind, ahead] = [at(1), at(2)];
  const live = async (server: typeof ahead, after: string) => appPerpLiveSchema.parse(await server.get("live", `/aftermath:${FIRST}/live?after=${after}`));
  await behind.get("live", `/aftermath:${FIRST}/live`);
  ahead.later(2_000);
  const first = appPerpCandlesSchema.parse(await ahead.get("candles", `/aftermath:${FIRST}/candles`));
  assert.equal(first.newest, `${NOW - (NOW % MINUTE)}-${NOW + 2_000}`);
  const old = await live(behind, first.newest!);
  assert.deepEqual([old.candles, old.newest, old.gap], [[], first.newest, false]);
  assert.deepEqual((await live(ahead, old.newest!)).candles, [], "read at the same moment, so nothing is new");
  ahead.later(20_000);
  const next = await live(ahead, old.newest!);
  assert.deepEqual([next.candles.map(({ close }) => close), next.newest], [["2"], `${NOW - (NOW % MINUTE)}-${NOW + 22_000}`]);
});

test("a venue that doesn't answer holds neither the other one's markets nor its own for long", async () => {
  const never = () => new Promise<never>(() => undefined);
  const { get } = world({ parchment: { markets: never, candles: never } });
  const began = performance.now();
  assert.equal(appPerpMarketAnswerSchema.parse(await get("market", `/aftermath:${FIRST}`)).market.symbol, "PUMP");
  assert.ok(performance.now() - began < 1_000, "one market waits for its own venue only");
  const { markets, missing_venues: missing } = appPerpMarketsSchema.parse(await get("list"));
  assert.deepEqual([markets.length, missing], [2, ["parchment"]]);
  await assert.rejects(get("market", `/parchment:${PUMP.objectId}`), { code: "service_unavailable" });
});

test("candles that waited for the shared tier carry the time they were read", async () => {
  const service = world({ shared: async (_key, load) => { service.later(800); return load(); } });
  const { newest } = appPerpCandlesSchema.parse(await service.get("candles", `/aftermath:${FIRST}/candles`));
  assert.equal(newest, `${NOW - (NOW % MINUTE)}-${NOW + 800}`);
});

test("a list that waited for a slow venue shows the other one as it is then", async () => {
  let price = 1n;
  const service = world({
    state: { markets: async () => [market(FIRST, { bestBid: price * 100_000_000n, bestAsk: price * 100_000_000n })] },
    parchment: { markets: () => new Promise(() => undefined), candles: async () => [] },
  });
  const list = service.get("list");
  await new Promise((resolve) => setImmediate(resolve));
  price = 2n;
  service.later(1_500);
  await service.get("market", `/aftermath:${FIRST}`);
  await new Promise((resolve) => setImmediate(resolve));
  const shown = appPerpMarketAnswerSchema.parse(await service.get("market", `/aftermath:${FIRST}`)).market.price_usd;
  assert.deepEqual([shown, appPerpMarketsSchema.parse(await list).markets[0]!.price_usd], ["0.2", "0.2"]);
});

test("a market that is asked for first doesn't take the day's numbers out of the list", async () => {
  const stats = new Map([[FIRST, { volumeUsd: 7, priceChangePercentage: 0.01 }]]);
  const { get } = world({ api: { dayStats: async () => { await new Promise((resolve) => setTimeout(resolve, 30)); return stats; }, pictures: async () => new Map(), candles: async () => [] } });
  const list = get("list");
  assert.equal(appPerpMarketAnswerSchema.parse(await get("market", `/aftermath:${FIRST}`)).market.volume_24h_usd, null);
  assert.equal(appPerpMarketsSchema.parse(await list).markets[0]!.volume_24h_usd, "7.00");
});

test("a list shows what a background read brought, even when nobody waited for it", async () => {
  let price = 1n;
  let hold: Promise<unknown> = Promise.resolve();
  let end: () => void = () => undefined;
  let endStats: () => void = () => undefined;
  const statsHold = new Promise<void>((resolve) => { endStats = resolve; });
  const service = world({
    state: { markets: async () => { const shown = price * 100_000_000n; await hold; return [market(FIRST, { bestBid: shown, bestAsk: shown })]; } },
    api: { dayStats: async () => { await statsHold; return new Map(); }, pictures: async () => new Map(), candles: async () => [] },
  });
  await service.get("market", `/aftermath:${FIRST}`);
  price = 2n;
  hold = new Promise<void>((resolve) => { end = resolve; });
  service.later(5_000);
  // It is served the old price and begins the next read. Then it waits for the day's numbers.
  const list = service.get("list");
  await new Promise((resolve) => setTimeout(resolve, 20));
  end();
  await new Promise((resolve) => setTimeout(resolve, 20));
  endStats();
  assert.equal(appPerpMarketsSchema.parse(await list).markets[0]!.price_usd, "0.2");
});

test("one venue that is slow holds a few people at most, and the other one's markets are there", async () => {
  const service = world({ parchment: { markets: () => new Promise(() => undefined), candles: async () => [] } });
  await service.get("market", `/aftermath:${FIRST}`);
  // The time of this clock stands still, so all of them still have their whole wait.
  const began = performance.now();
  const seconds = () => Math.floor((performance.now() - began) / 500);
  const waits = Array.from({ length: 16 }, () => service.get("market", `/parchment:${PUMP.objectId}`).then(() => "shown", seconds));
  await service.get("market", `/aftermath:${FIRST}`);
  assert.equal(seconds(), 0);
  assert.equal((await Promise.all(waits)).filter((after) => after === 0).length >= 16 - VENUE_WAITERS, true);
});

test("a look at one venue's market takes no place from those who wait for the other one", async () => {
  let end: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { end = resolve; });
  const service = world({ parchment: { markets: async () => { await wait; return [facts]; }, candles: async () => [] } });
  for (let time = 0; time < 5; time += 1) await service.get("market", `/aftermath:${FIRST}`);
  const other = service.get("market", `/parchment:${PUMP.objectId}`);
  setTimeout(end, 50);
  assert.equal(appPerpMarketAnswerSchema.parse(await other).market.venue, "parchment");
});

test("a chart that is held is answered while others wait for a slow venue", async () => {
  const slow = Promise.withResolvers<ApiCandle[]>();
  let first = true;
  const { get, list } = world({
    api: {
      dayStats: async () => new Map(), pictures: async () => new Map(),
      candles: async (id, _resolution, from, to) => { if (id === FIRST && first) return [candle(from, 0.51), candle(to - (to % MINUTE), 0.52)]; return slow.promise; },
    },
  });
  await list();
  const path = (id: string) => `/aftermath:${id}/candles?interval=1m&limit=60`;
  appPerpCandlesSchema.parse(await get("candles", path(FIRST)));
  first = false;
  const waits = Array.from({ length: 12 }, () => get("candles", path(SECOND)).then(() => "answered", (error: { code?: string }) => error.code));
  await new Promise((resolve) => setImmediate(resolve));
  appPerpCandlesSchema.parse(await get("candles", path(FIRST)));
  slow.resolve([candle(NOW - MINUTE, 0.5)]);
  assert.deepEqual((await Promise.all(waits)).filter((end) => end === "service_unavailable").length, 5);
});

test("when charts and prices of a slow venue take all places, the other venue is still shown", async () => {
  const never = new Promise<never>(() => undefined);
  const { get } = world({
    state: { markets: () => never },
    api: { dayStats: () => never, pictures: () => never, candles: () => never },
    parchment: { markets: async () => [facts], candles: () => never },
  });
  const key = (id: string) => `/aftermath:${id}/candles?interval=1m&limit=60`;
  const waits = [
    ...Array.from({ length: 7 }, () => get("candles", key(FIRST))),
    ...Array.from({ length: 3 }, () => get("live", `/aftermath:${FIRST}/live?interval=1m`)),
  ];
  for (const wait of waits) wait.catch(() => undefined);
  await new Promise((resolve) => setImmediate(resolve));
  await get("market", `/parchment:${PUMP.objectId}`);
  const list = appPerpMarketsSchema.parse(await get("list"));
  assert.deepEqual([list.markets.map(({ venue }) => venue), list.missing_venues], [["parchment"], ["aftermath"]]);
  const live = appPerpLiveSchema.parse(await get("live", `/parchment:${PUMP.objectId}/live?interval=1m&after=1798415000000-1798415000001`));
  assert.deepEqual([live.market.symbol, live.candles, live.newest], ["PUMP", [], "1798415000000-1798415000001"]);
  await Promise.allSettled(waits);
});

test("a list says when its older venue was asked, and not when somebody looked", async () => {
  const away = async () => { throw new AftermathReadError("away"); };
  let isAway = false;
  const { markets, later } = world({ state: { markets: async () => { if (isAway) throw new AftermathReadError("away"); return [market(FIRST)]; } } });
  assert.equal((await markets.list()).readAtMs, NOW);
  isAway = true;
  later(5_000);
  await markets.list();
  await new Promise((resolve) => setImmediate(resolve));
  const held = await markets.list();
  assert.deepEqual([held.readAtMs, held.missing], [NOW, []]);
  later(7_000);
  const without = await markets.list();
  assert.deepEqual([without.missing, without.readAtMs! > NOW], [["aftermath"], true]);
  assert.equal((await world({ state: { markets: away }, parchment: { markets: away, candles: away } }).markets.list()).readAtMs, null);

  // A venue that answers without a market has no part in the list, so the list isn't as old as that answer.
  let gone = false;
  const empty = world({ state: { markets: async () => { if (gone) throw new AftermathReadError("away"); return []; } } });
  await empty.markets.list();
  gone = true;
  empty.later(5_000);
  await empty.markets.list();
  await new Promise((resolve) => setImmediate(resolve));
  const other = await empty.markets.list();
  assert.deepEqual([other.missing, other.readAtMs], [["aftermath"], NOW + 5_000]);
});
