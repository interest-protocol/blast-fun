import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, replaceEqualDeep } from "@tanstack/react-query";
import { PublicError } from "#web/lib/errors.ts";
import { QueryRefusal, QueryTransientError } from "#web/lib/query/client.ts";
import { homeCoinKey } from "./home-model.ts";
import { currentDexDay, frameLeadsMove, keepSaleProgress, keepTraderStats, marketRetryAfterAt, marketRetryDelay, marketValuesAt, marketValuesCheckpoint, valuesPageCheckpoint, readMarketWithCooldown, retainMarketValues, retryMarketRead, TRADER_STATS_HOLD_MS, type HeldDexDay, type HeldTraderStats } from "./market-refresh";
import { noTradesStat } from "#web/components/social/bonding/coin-checks.ts";
import { coinPageQuery, coinsByIdsQuery, discoverQuery } from "./home-client";
import { HOME_DEFAULT_QUERY } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { observedHomePrice } from "@blast/server/modules/social/home/coins.ts";

test("Home retains quiet-pool observations and real zero, with their actual timestamps", () => {
  assert.deepEqual(observedHomePrice("0.2", "1000", 600_000), { price: "0.2", asOfMs: 1000 });
  assert.deepEqual(observedHomePrice("0", "1000", 600_000), { price: "0", asOfMs: 1000 });
  for (const price of [null, "-1", "NaN", "Infinity", ""]) assert.equal(observedHomePrice(price, "1000", 600_000), null);
  assert.equal(observedHomePrice("1", "700000", 600_000), null);
});

test("partial market failures keep observed values without giving them a fresh timestamp", () => {
  const before = { presale_id: "a", coin_type: "type-a", lifecycle: "migrated", price_usd: "0", price_as_of_ms: 1000, fdv_usd: "0", change_24h_bps: 0, change_24h_from_ms: 900 } as HomeCoin;
  const missing = { ...before, price_usd: null, price_as_of_ms: null, fdv_usd: null, change_24h_bps: null, change_24h_from_ms: undefined };
  const held = retainMarketValues({ coins: [before], as_of: { timestamp_ms: 1500 } }, { coins: [missing], as_of: { timestamp_ms: 1600 } });
  assert.deepEqual(held.coins, [{ ...before, retainedMarketAsOf: 1500, retainedMarketCheckpoint: null }]);
  assert.deepEqual(retainMarketValues(held, { coins: [missing], as_of: { timestamp_ms: 1700 } }).coins, held.coins);
  const inputs = { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: null, baselines_until_ms: 2000 };
  const fullDay = { ...before, change_24h_from_ms: undefined, live_inputs: { ...inputs, open_24h_usd: "1", open_24h_until_ms: 1800, price_checkpoint: 4 } };
  const next = { ...missing, change_24h_from_ms: 1200, live_inputs: { ...inputs, open_24h_usd: "2", open_24h_until_ms: 1900, baselines_until_ms: 2100 } };
  const kept = retainMarketValues({ coins: [fullDay] }, { coins: [next] });
  assert.deepEqual(kept.coins[0]!.live_inputs, fullDay.live_inputs);
  assert.equal(kept.coins[0]!.change_24h_from_ms, undefined);
  const opened = retainMarketValues({ coins: [fullDay] }, { coins: [{ ...next, live_inputs: { ...next.live_inputs, open_window_usd: "3" } }] });
  assert.equal(opened.coins[0]!.live_inputs?.open_window_usd, "3", "a held price keeps the open the new read measured");
  assert.equal(retainMarketValues({ coins: [before] }, { coins: [{ ...missing, coin_type: "different" }] }).coins[0]!.price_usd, null);
  assert.equal(retainMarketValues({ coins: [before] }, { coins: [{ ...missing, lifecycle: "open" }] }).coins[0]!.price_usd, null);
});

// This fails if an answer renews values it does not hold, or a server that is behind passes its figures off as new.
test("market values are as old as the server's lag, their time in a cache and the page they were kept from", () => {
  const row = (coin_type: string) => ({ presale_id: null, coin_type }) as HomeCoin;
  const page = { as_of: { checkpoint: 9, timestamp_ms: 490_000, lag_ms: 3_000 }, row_clocks: { [homeCoinKey(row("0x9::late::LATE"))]: { as_of: { checkpoint: 5, timestamp_ms: 460_000, lag_ms: 33_000 } } } };
  assert.equal(marketValuesAt(page, row("0x9::now::NOW"), 500_000), 490_000);
  assert.equal(marketValuesAt(page, row("0x9::late::LATE"), 500_000), 460_000, "a row with its own clock");
  const kept = (retainedMarketAsOf: number | null) => marketValuesAt(page, { ...row("0x9::now::NOW"), retainedMarketAsOf } as HomeCoin, 500_000);
  assert.equal(kept(430_000), 430_000);
  assert.equal(kept(null), 0, "kept from an unknown time");
  // The checkpoint a streamed price is compared with: the page's, or that of the page the values are kept from.
  assert.equal(marketValuesCheckpoint(page, row("0x9::now::NOW")), 9);
  assert.equal(marketValuesCheckpoint(page, row("0x9::late::LATE")), 5);
  assert.equal(marketValuesCheckpoint(page, { ...row("0x9::now::NOW"), retainedMarketCheckpoint: 4 } as HomeCoin), 4);
  assert.equal(marketValuesCheckpoint(page, { ...row("0x9::now::NOW"), retainedMarketCheckpoint: null } as HomeCoin), null);
});

// This fails if the market's own checkpoint puts a frame's move behind a page the frame is newer than, or a page without a price puts one before a newer price.
test("a frame leads the page a coin's values came with, and kept values only up to their market's checkpoint", () => {
  const coin = (price_checkpoint: number, price_usd: string | null) => ({
    presale_id: null, coin_type: "0x9::a::A", lifecycle: "migrated", price_usd, price_as_of_ms: price_usd && 1_000, fdv_usd: price_usd, change_24h_bps: null,
    live_inputs: { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: "1", baselines_until_ms: 2_000, ...(price_usd && { price_checkpoint }) },
  }) as unknown as HomeCoin;
  const at = (checkpoint: number) => ({ as_of: { checkpoint, timestamp_ms: 1_000, lag_ms: 0 } });
  for (const [market, kept101] of [[101, true], [102, false]] as const) {
    const first = { ...at(100), coins: [coin(market, "0.9")] };
    assert.deepEqual([100, 101].map((frame) => frameLeadsMove(first, first.coins[0]!, frame)), [false, true], `page 100, market ${market}`);
    let held = retainMarketValues(first, { ...at(120), coins: [coin(market, null)] });
    // A page after that keeps the same values, still those of page 100.
    held = retainMarketValues(held, { ...at(140), coins: [coin(market, null)] });
    assert.equal(valuesPageCheckpoint(held, held.coins[0]!), 100);
    assert.equal(marketValuesCheckpoint(held, held.coins[0]!), market, "the market cap goes by the market's checkpoint");
    assert.equal(frameLeadsMove(held, held.coins[0]!, 101), kept101, `kept from page 100, market ${market}`);
  }
});

// This fails if a retry whose timer fires a little early asks a busy server before the time it named.
test("a read a moment before the server's deadline waits for it", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const query = client.getQueryCache().build(client, { queryKey: ["market"] });
  const busy = new PublicError("Busy.", { httpStatus: 429, retryAfterSeconds: 1 });
  await assert.rejects(readMarketWithCooldown(query, () => Promise.reject(busy)));
  const deadline = marketRetryAfterAt(query);
  const early = t.mock.method(Date, "now", () => deadline - 30);
  const asked = readMarketWithCooldown(query, async () => Date.now());
  early.mock.restore();
  assert.ok(await asked >= deadline);
});

test("partial market failures retain each standalone coin's own observed price", () => {
  const native = (coin_type: string, price_usd: string, price_as_of_ms: number) => ({
    presale_id: null, coin_type, lifecycle: "migrated", price_usd, price_as_of_ms,
    fdv_usd: null, change_24h_bps: null,
  }) as HomeCoin;
  const before = [native("type-cetus", "0.25", 1000), native("type-bluefin", "0.75", 2000)];
  const missing = before.map(coin => ({ ...coin, price_usd: null, price_as_of_ms: null }));
  assert.deepEqual(retainMarketValues({ coins: before }, { coins: missing }).coins, before.map(coin => ({ ...coin, retainedMarketAsOf: null, retainedMarketCheckpoint: null })));
});

const traded = (key: string, trader_stats?: HomeCoin["trader_stats"], window = "24h") => ({
  presale_id: null, coin_type: `type-${key}`, lifecycle: "migrated", price_usd: "1", price_as_of_ms: 1000, fdv_usd: "1", change_24h_bps: 0,
  activity: { window, to_ms: 5000 }, ...(trader_stats && { trader_stats }),
}) as unknown as HomeCoin;
const known = { top10_bps: 2_200, dev: { bps: 300, sold: false }, net_usd: null, net_as_of_ms: null };
/** A Discover page as the server dates it (`clock_ms`). */
const at = (clock_ms: number, ...coins: HomeCoin[]) => ({ clock_ms, coins });
const T0 = 1_000_000;

/** The Discover read through its real merge point (structural sharing in the query cache), as the list reads it. */
function discoverCache() {
  const client = new QueryClient();
  const options = discoverQuery(HOME_DEFAULT_QUERY, true);
  // `fetchQuery` resolves with the raw response; the list reads the cached page after the merge.
  return async (page: ReturnType<typeof at>) => {
    await client.fetchQuery({ ...options, queryFn: async () => page as never, staleTime: 0 });
    return client.getQueryData(options.queryKey)!;
  };
}

test("a Trending refresh without trader stats keeps each coin's last-known ones", async () => {
  const read = discoverCache();
  await read(at(T0, traded("a", known), traded("b", { ...known, top10_bps: 4_100 })));
  const held = (await read(at(T0 + 2_000, traded("a"), traded("b"), traded("c")))).coins;
  assert.deepEqual(held.map((coin) => coin.trader_stats?.top10_bps), [2_200, 4_100, undefined], "dropped stats stay; a coin never seen with them gets none");
  // A server older than `net_as_of_ms` dates the held net by its own read, never the newer row's.
  const legacy = { top10_bps: 1, dev: null, net_usd: "5.00" };
  assert.equal(keepTraderStats(at(T0, traded("d", legacy)), at(T0, { ...traded("d"), activity: { window: "24h", to_ms: 9000 } } as unknown as HomeCoin)).coins[0]!.trader_stats?.net_as_of_ms, 5000);
  assert.equal(keepTraderStats(at(T0, traded("e", known, "1h")), at(T0, traded("e"))).coins[0]!.trader_stats, undefined, "another window's stats are never kept");
});

test("held trader stats expire by the server clock, a coin that re-enters mid-spell stays blank, and price retention composes", () => {
  const first = keepTraderStats(at(T0, traded("a", known)), at(T0 + 2_000, traded("a")));
  assert.equal(first.coins[0]!.trader_stats?.top10_bps, 2_200, "first degraded refresh: held");
  assert.equal((first.coins[0] as HeldTraderStats).traderStatsAsOfMs, T0, "dated by the page they came from");
  // The age counts from the stats' own page, not from each copy forward.
  const later = keepTraderStats(first, at(T0 + TRADER_STATS_HOLD_MS, traded("a")));
  assert.equal(later.coins[0]!.trader_stats?.top10_bps, 2_200, "still inside the bound");
  const expired = keepTraderStats(later, at(T0 + TRADER_STATS_HOLD_MS + 1, traded("a")));
  assert.equal("trader_stats" in expired.coins[0]!, false, "past the bound the whole field goes");
  assert.equal(keepTraderStats(expired, at(T0 + TRADER_STATS_HOLD_MS + 2, traded("a"))).coins[0]!.trader_stats, undefined, "and stays gone");
  // A cached page reopened 25 minutes later gets no extra time: its stats are already old.
  assert.equal(keepTraderStats(at(T0, traded("a", known)), at(T0 + 25 * 60_000, traded("a"))).coins[0]!.trader_stats, undefined);

  // A coin that left the page and comes back during the spell has no last-known stats on the last page: blank.
  const left = keepTraderStats(first, at(T0 + 3_000, traded("b")));
  assert.equal(keepTraderStats(left, at(T0 + 4_000, traded("a"), traded("b"))).coins[0]!.trader_stats, undefined);

  // A row missing both its price and its stats keeps both, as the Discover read composes the merges.
  const unpriced = { ...traded("a"), price_usd: null, price_as_of_ms: null, fdv_usd: null, change_24h_bps: null } as HomeCoin;
  const both = retainMarketValues(at(T0, traded("a", known)), keepTraderStats(at(T0, traded("a", known)), at(T0 + 2_000, unpriced))).coins[0]!;
  assert.equal(both.price_usd, "1");
  assert.equal(both.trader_stats?.top10_bps, 2_200);
});

test("a Trending refresh that carries trader stats replaces the last-known ones", async () => {
  const read = discoverCache();
  await read(at(T0, traded("a", known)));
  const fresh = { top10_bps: 1_500, dev: { bps: 0, sold: true }, net_usd: "12.00", net_as_of_ms: 6000 };
  assert.deepEqual((await read(at(T0 + 2_000, traded("a", fresh)))).coins[0]!.trader_stats, fresh);
});

test("market retries are bounded, respect Retry-After and refuse auth retries", () => {
  const rate = new QueryRefusal("rate_limited", { httpStatus: 429, retryAfterSeconds: 25 });
  assert.equal(retryMarketRead(0, rate), true);
  assert.equal(marketRetryDelay(0, rate), 25_000);
  assert.equal(retryMarketRead(3, rate), false);
  assert.equal(retryMarketRead(0, new QueryRefusal("auth", { httpStatus: 401 })), false);
  assert.equal(retryMarketRead(2, new QueryTransientError()), false);
});

test("simultaneous automatic and manual market reads share one in-flight query", async () => {
  const client = new QueryClient();
  let resolve: (value: number) => void = () => {};
  let calls = 0;
  const options = { queryKey: ["home", "market"], queryFn: () => { calls += 1; return new Promise<number>(done => { resolve = done; }); }, staleTime: 0 };
  const auto = client.fetchQuery(options);
  const manual = client.fetchQuery(options);
  assert.equal(calls, 1);
  resolve(7);
  assert.deepEqual(await Promise.all([auto, manual]), [7, 7]);
  client.clear();
});

// Fails if an older edge copy steps a sale row back (cancelled to funded at the liquidity deadline, or open figures
// down), if an unknown lifecycle is ignored instead of read, or if an unchanged answer gets a new identity.
test("a sale row keeps the furthest it has been seen, and an unchanged answer keeps its identity", () => {
  const row = (lifecycle: string, raised: string, participants: number) => ({ coins: [{
    presale_id: "s", lifecycle, sale: { start_ms: 0, end_ms: 1, raise_target: "10", raised, participants },
  } as HomeCoin] });
  const seen = (old: unknown, next: ReturnType<typeof row>) => keepSaleProgress(old, next).coins[0];
  assert.equal(seen(row("cancelled", "8", 3), row("funded", "8", 3))?.lifecycle, "cancelled", "cancelled ranks above funded");
  assert.equal(seen(row("funded", "8", 3), row("cancelled", "8", 3))?.lifecycle, "cancelled");
  assert.equal(seen(row("migrated", "8", 3), row("open", "8", 3))?.lifecycle, "migrated");
  assert.deepEqual(seen(row("open", "5", 4), row("open", "3", 6))?.sale, { start_ms: 0, end_ms: 1, raise_target: "10", raised: "5", participants: 6 });
  assert.equal(seen(row("open", "5", 4), row("settling", "5", 4))?.lifecycle, "settling", "an unknown lifecycle is read");
  assert.equal(seen(row("settling", "5", 4), row("open", "6", 4))?.lifecycle, "open", "and does not pin the row");
  assert.equal(seen(row("funded", "8", 3), row("funded", "6", 2))?.sale?.raised, "6", "after the sale, figures stand as read");
  const old = row("open", "5", 4);
  assert.equal(replaceEqualDeep(old, keepSaleProgress(old, row("open", "5", 4))), old, "nothing changed: the old object");
  assert.notEqual(replaceEqualDeep(old, keepSaleProgress(old, row("open", "6", 4))), old);
});

test("a coin page refresh without trader stats keeps the coin's last Top 10 and dev share", async () => {
  const client = new QueryClient();
  const options = coinsByIdsQuery(["type-a"], "24h", undefined, "row");
  const read = async (page: ReturnType<typeof at>) => {
    await client.fetchQuery({ ...options, queryFn: async () => page as never, staleTime: 0 });
    return client.getQueryData(options.queryKey)!.coins[0]!.trader_stats;
  };
  assert.equal((await read(at(T0, traded("a", known))))?.top10_bps, 2_200);
  assert.deepEqual((await read(at(T0 + 2_000, traded("a"))))?.dev, known.dev, "one read that missed the holder-health budget keeps the figures");
  assert.equal(await read(at(T0 + TRADER_STATS_HOLD_MS + 1, traded("a"))), undefined, "past the hold they go, as on Trending");
});

/** The coin page's own read through its real merge point, for a coin whose volume and counts come from one day of DEX trades. */
function coinPageCache() {
  const client = new QueryClient();
  const options = coinPageQuery({ coinType: "type-a" });
  type Day = Pick<HomeCoin, "dex_volume" | "dex_swaps">;
  const day = (to: number, usd: string, buys: number): Day => ({
    dex_volume: { usd, usd_complete: true, venues: { cetus: { usd, usd_complete: true }, bluefin: { usd: "0.00", usd_complete: true } } },
    dex_swaps: { scope: "cetus_bluefin", count: buys, sides: { buys, sells: 0 }, market_checkpoint: to, to_ms: T0 + to },
  });
  const read = async (checkpoint: number, dex: Day = {}, clock = T0 + checkpoint, lag_ms = 0) => {
    const coin = { ...traded("a"), price_usd: String(checkpoint), holders: checkpoint, ...dex } as HomeCoin;
    await client.fetchQuery({ ...options, queryFn: async () => ({ ...at(clock, coin), as_of: { checkpoint, timestamp_ms: T0 + checkpoint, lag_ms } }) as never, staleTime: 0 });
    const kept = client.getQueryData(options.queryKey)!;
    const { price_usd, holders, dex_volume, dex_swaps, heldDexDay } = kept.coins[0] as HomeCoin & HeldDexDay;
    return { price: price_usd, holders, lag: kept.as_of.lag_ms, usd: dex_volume?.usd, buys: dex_swaps?.sides?.buys, to: dex_swaps && dex_swaps.to_ms - T0, ...(heldDexDay && { waiting: heldDexDay.dex_swaps!.to_ms - T0 }) };
  };
  return { day, read };
}

// Reviewed at 54025b9ab: $10 of volume stood beside 0 buys, whichever of the two answers came first.
test("the day of DEX trades stays one count: its volume, sides and cutoff are the later one's", async () => {
  const [late, early] = [{ usd: "0.00", buys: 0, to: 150 }, { usd: "10.00", buys: 1, to: 130 }];
  const first = coinPageCache();
  await first.read(100, first.day(150, "0.00", 0));
  assert.deepEqual(await first.read(120, first.day(130, "10.00", 1)), { price: "120", holders: 120, lag: 0, ...late });
  const second = coinPageCache();
  assert.deepEqual(await second.read(120, second.day(130, "10.00", 1)), { price: "120", holders: 120, lag: 0, ...early });
  assert.deepEqual(await second.read(100, second.day(150, "0.00", 0)), { price: "100", holders: 100, lag: 0, ...late });
  assert.deepEqual(await second.read(160, second.day(150, "3.00", 2)), { price: "160", holders: 160, lag: 0, usd: "3.00", buys: 2, to: 150 }, "of two counts to one time, the new answer's");
});

test("everything else of the coin page is the new answer's, with that answer's own age", async () => {
  const { day, read } = coinPageCache();
  await read(120, day(120, "5.00", 5));
  assert.deepEqual(await read(100, day(100, "1.00", 1), T0 + 100, 180_000), { price: "100", holders: 100, lag: 180_000, usd: "5.00", buys: 5, to: 120 });
});

// Reviewed at c05f36edf: noon's zero said "No trades in the last 24 hours" until noon the next day, and noon's $443 stayed the day's volume.
test("an answer without a day of DEX trades leaves none for today, and the last one waits for the block that says its time", async () => {
  const { day, read } = coinPageCache();
  const none = { lag: 0, usd: undefined, buys: undefined, to: undefined };
  await read(100, day(100, "443.00", 3));
  assert.deepEqual(await read(200), { price: "200", holders: 200, ...none, waiting: 100 });
  assert.deepEqual(await read(300, {}, T0 + 99 + 86_400_000), { price: "300", holders: 300, ...none, waiting: 100 }, "through any number of answers");
  assert.deepEqual(await read(400, day(90, "1.00", 1)), { price: "400", holders: 400, lag: 0, usd: "443.00", buys: 3, to: 100 }, "still later than an older count");
  await read(500);
  assert.deepEqual(await read(600, {}, T0 + 100 + 86_400_000), { price: "600", holders: 600, ...none }, "gone once it is a day old");
});

test("a day of DEX trades counted over a day ago is no volume and no quiet day, though no newer answer came", () => {
  const { day } = coinPageCache();
  const [DAY, counted] = [86_400_000, 3 * 86_400_000];
  const quiet = { ...traded("a"), venue: "bluefin", launched_ms: T0, activity: { window: "24h", to_ms: T0 + counted, buyers: 0, sellers: 0 }, ...day(counted, "0.00", 0) } as unknown as HomeCoin;
  const warning = (now: number | null) => noTradesStat([currentDexDay(quiet, now)])?.say;
  const said = "No trades in the last 24 hours";
  assert.deepEqual([null, T0 + counted + DAY - 1, T0 + counted + DAY].map(warning), [said, said, undefined]);
  assert.equal(currentDexDay(quiet, T0 + counted + DAY).dex_volume, undefined);
});

test("partial failures use each coin's clock for held stats and prices", () => {
  const before = {
    ...at(T0, traded("a", known), traded("b", known)),
    as_of: { timestamp_ms: T0 },
    row_clocks: { "type-b": { clock_ms: T0 + 55_000, as_of: { timestamp_ms: T0 + 55_000 } } },
  };
  const missing = { ...traded("b"), price_usd: null, price_as_of_ms: null };
  const next = at(T0 + 61_000, traded("a"), missing);
  const held = retainMarketValues(before, keepTraderStats(before, next));
  assert.equal(held.coins[0]?.trader_stats, undefined);
  assert.deepEqual(held.coins[1]?.trader_stats, known);
  assert.equal((held.coins[1] as HomeCoin & { retainedMarketAsOf: number }).retainedMarketAsOf, T0 + 55_000);
  const later = { ...next, row_clocks: { "type-b": { clock_ms: T0 + 116_000 } } };
  assert.equal(keepTraderStats(held, later).coins[1]?.trader_stats, undefined);
});
