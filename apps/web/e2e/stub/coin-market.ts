/**
 * The coin page's market reads, answered as blast-infra answers them: one pool, its candles, its
 * trades, and the launch's classified activity.
 *
 * Without these the page had no plot and no tape. A bonding coin hid that well -- the graduation
 * card fills the plot's space -- but the page stood 1064px tall at 1440, shorter than the window,
 * with "Launch activity couldn't load" where the trades belong. Nothing about a column that
 * scrolls, a Buy box that stays, or a stat row above a plot can be judged on a page with nothing to
 * scroll.
 *
 * Every body comes from the fixtures the unit tests read, with the fixture's own identifiers
 * rewritten to this coin's, so a row on Home opens a page whose plot and trades are its own.
 */
import { HOME_HOLDERS_DEFAULT, type HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { parseTraderProfilesRequest, traderProfileKey, TRADER_PROFILES_PATH, type TraderProfilesWithReturns } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { activityCursor } from "../../../../packages/core/src/modules/launchpad-contract/activity.ts";
import { decodeCursor, encodeCursor } from "../../../../packages/core/src/modules/launchpad-contract/cursor.ts";
import { classifiedActivityBody, venueTradesBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts";
import { launchRewardsBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { candleFixtureBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/chart-fixtures.ts";
import { COIN_FIXTURE, curvePoolBody, venuePoolBody, wireProvenance } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { FACES } from "./busy-faces.ts";
import { launchIdOf, POOL_COIN, type BoardCoin } from "./board.ts";
import { coinRewrites, rewrite, venuePoolOf } from "./coin-fixtures.ts";
import { json, type Route, type RouteRequest } from "./route.ts";

/** The intervals the chart's chips offer; anything else falls back to a minute. */
const INTERVALS = new Set(["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);

/** The board coin a launch id or pool id names, or null when the stub does not carry it. */
function coinByLaunch(request: RouteRequest, id: string): BoardCoin | null {
  for (const coin of request.live.board.coins.values()) {
    if (launchIdOf(coin.n) === id || venuePoolOf(coin.n) === id) return coin;
  }
  return null;
}

/** Every read of a coin's market is stamped mainnet, as this stub's other market routes are. */
const stamped = (body: Record<string, unknown>) =>
  ({ ...body, provenance: { ...wireProvenance(Date.now(), 1_000), network: "mainnet" } });

/** This coin's copy of a fixture body: the fixture's launch, pool, type and ticker become its own. */
const forCoin = (body: Record<string, unknown>, coin: BoardCoin) =>
  stamped(rewrite(body, coinRewrites(coin)) as Record<string, unknown>);

/**
 * One pool: the curve's for a coin still on it, the venue's for a graduated coin. The page reads
 * this before the candles, to learn which pool it is charting, so a 404 here left the plot empty
 * however well the candles answered.
 */
function pool(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.pool ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown pool" } }, 404);
  const body = request.params.venue === "blast_curve"
    ? curvePoolBody(coin.lane === "graduated" ? "migrated" : "live", Date.now(), 1_000)
    : venuePoolBody(Date.now(), 1_000);
  return json(forCoin(body, coin));
}

const HOUR = 3_600_000, BUSY_HOURS = 48;
/** The coin whose chart is busy (`stub.busyChart`): two days of hourly candles, and 120 trades by 25 wallets over them. */
let busyChart: string | null = null;
export const setBusyChart = (symbol: string | null) => { busyChart = symbol; };
const busyFrom = () => Math.floor(Date.now() / HOUR) * HOUR - (BUSY_HOURS - 1) * HOUR;
/** A decimal as the backend writes one: no exponent, no zeros at the end. */
const decimal = (value: number) => value.toFixed(24).replace(/\.?0+$/, "");

/** The fixture's last candle, repeated each hour in a slow wave that ends in this hour. */
function busyCandles(body: Record<string, unknown>, from = 0, to = Infinity) {
  const last = (body.candles as Record<string, unknown>[]).at(-1);
  if (!last) return body;
  const close = (index: number) => Number(last.close) * (1 + .3 * Math.sin(index / 6));
  const candles = Array.from({ length: BUSY_HOURS }, (_, index) => {
    // A candle opens where the one before it closed.
    const ends = [close(index - 1), close(index)] as const;
    return { ...last, bucket_start: busyFrom() + index * HOUR, open: decimal(ends[0]), high: decimal(Math.max(...ends) * 1.04), low: decimal(Math.min(...ends) * .96), close: decimal(ends[1]) };
  });
  return { ...body, candles: candles.filter((candle) => candle.bucket_start >= from && candle.bucket_start <= to) };
}

/** What one SUI costs here, as in the stub's price reads. */
const SUI_USD = 3.2;
/** A trade's amounts for these dollars, at `row`'s own price. */
function amountsFor(row: Record<string, unknown>, dollars: number) {
  const quote = BigInt(Math.round(dollars / SUI_USD * 1e9));
  return { quote_amount: String(quote), meme_amount: String(BigInt(String(row.meme_amount)) * quote / BigInt(String(row.quote_amount))) };
}

type WireTrade = Record<string, unknown> & { checkpoint: number; pool_key: string };
/** The trades a spec sent (`nextPoolTrade`), newest first: a read after one has it too. */
const sent = new Map<number, WireTrade[]>();
export const forgetSentTrades = () => sent.clear();

/** A page of the coin's own trades: its curve's while it is on it, else its venue pool's. */
function tradesBody(coin: BoardCoin, limit: number, now: number, lagMs?: number) {
  const body = forCoin(venueTradesBody({ before: null, limit }, now, lagMs), coin) as unknown as { trades: WireTrade[] };
  if (coin.lane === "graduated") return body;
  // A curve's trade is a buy or a sell, not a swap, and names no pool of a venue.
  return { ...body, trades: body.trades.map((trade) => ({ ...trade, pool_key: `blast_curve:${launchIdOf(coin.n)}`, venue: "blast_curve", kind: String(trade.side), venue_swap: null } as WireTrade)) };
}

/**
 * The coin's newest pool trade, past what every read here has answered, for `volume_usd` dollars by `trader`: what the
 * live line sends the coin's own page. Its amounts are worth those dollars at the same price, as the chart closes a candle
 * at what its last trade paid; `move` times that price when it is given.
 */
export function nextPoolTrade(coin: BoardCoin, now: number, { move = 1, ...trade }: { side: string; trader: string; volume_usd: string; move?: number }) {
  const [row] = tradesBody(coin, 1, now).trades;
  const earlier = sent.get(coin.n) ?? [];
  const checkpoint = (earlier[0]?.checkpoint ?? row!.checkpoint) + 100;
  const amounts = amountsFor(row!, Number(trade.volume_usd));
  const next = { ...row!, ...amounts, meme_amount: String(Math.round(Number(amounts.meme_amount) / move)), price: decimal(Number(row!.price) * move), ...trade, checkpoint, cursor: `${checkpoint}:0:0:0`, timestamp_ms: now };
  sent.set(coin.n, [next, ...earlier]);
  return next;
}

/** What the server says of a launch's coin right after a trade: every window counted anew, this trade in it. */
export function sentTradesFrame(coin: BoardCoin, { checkpoint, timestamp_ms, pool_key }: Readonly<{ checkpoint: number; timestamp_ms: number; pool_key: string }>) {
  const trades = sent.get(coin.n) ?? [];
  const quote = (side: string) => String(trades.filter((trade) => trade.side === side).reduce((sum, trade) => sum + BigInt(String(trade.quote_amount)), 0n));
  const buys = trades.filter(({ side }) => side === "buy").length;
  const window = { buys, sells: trades.length - buys, trades: trades.length, buy_quote: quote("buy"), sell_quote: quote("sell"), change_bps: null };
  return {
    type: "coin_stats", coin: coin.coinType, pool_key, checkpoint, timestamp_ms, cursor: `${checkpoint}:0:0:1`, price: trades[0]?.price,
    quote_usd: { price: String(SUI_USD * 1e8), expo: -8, publish_time: Math.floor(timestamp_ms / 1_000), age_ms: 0 }, quote_decimals: "9",
    windows: { "5m": { ...window, change_bps: "250" }, "1h": window, "6h": window, "24h": window },
  };
}

const busyWallet = (index: number) => `0x${index.toString(16).padStart(64, "0")}`;
/** The busy chart's traders with a profile, by wallet: the first ten have a picture, the others the drawn default. The other 11 wallets have no name. */
const BUSY_PEOPLE = new Map(([[2, "mika"], [3, "tidepool"], [5, "juno_k"], [6, "the_longest_name_yet"], [9, "sol_and_sea"], [11, "pepper"], [14, "nightowl"], [17, "rui"], [20, "goldie"], [23, "kato"], [12, "blobfish"], [15, "zed"], [18, "marble"], [21, "ferro"]] as const)
  .map(([index, callsign], at) => [busyWallet(index), { callsign, avatarUrl: FACES[at] ?? null }]));

/** The busy coin's 120 trades by 25 wallets, newest first, from $20 to $2,400. Their amounts are worth those dollars. */
function busyTrades(coin: BoardCoin) {
  const [row] = (forCoin(venueTradesBody({ before: null, limit: 1 }, Date.now(), 1_000), coin) as unknown as { trades: Record<string, unknown>[] }).trades;
  return Array.from({ length: 120 }, (_, index) => ({ index, timestamp_ms: busyFrom() + (index % BUSY_HOURS) * HOUR + 60_000 + index }))
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms)
    .map(({ index, timestamp_ms }, at) => {
      const dollars = 20 + (index * 37) % 2_400;
      return { ...row!, ...amountsFor(row!, dollars), cursor: `${1_000 + at}:0:0:0`, checkpoint: 1_000 + at, side: index % 2 ? "sell" : "buy", trader: busyWallet(index % 25 + 1), timestamp_ms, volume_usd: String(dollars) };
    }).reverse();
}

/** Who made the trades a page asks about: the busy chart's people, and nobody elsewhere. */
function traderProfiles(request: RouteRequest): Response {
  const traders = parseTraderProfilesRequest(request.url, Date.now());
  if (!traders) return json({ error: { code: "bad_request" } }, 400);
  const profiles = Object.fromEntries(traders.map((trader) => [traderProfileKey(trader), busyChart && BUSY_PEOPLE.get(trader.address) || null]));
  return json({ profiles, sellReturns: {} } satisfies TraderProfilesWithReturns);
}

/**
 * One pool's candle page, from the same trades the chart's unit tests read.
 *
 * The fixture's builder rather than a walk of our own: the page is bounded by the migration the
 * curve recorded -- the reader refuses curve candles after it and venue candles before it -- and a
 * page that misses that marker is refused whole, which is what made the plot say "Price history
 * couldn't load" while every read answered 200.
 */
function poolCandles(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.pool ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown pool" } }, 404);
  const asked = request.url.searchParams.get("interval") ?? "1m";
  const interval = INTERVALS.has(asked) ? asked : "1m";
  const bound = (name: string) => (request.url.searchParams.has(name) ? Number(request.url.searchParams.get(name)) : undefined);
  const body = candleFixtureBody(
    request.params.venue === "blast_curve" ? "curve" : "venue",
    coin.lane === "graduated" ? "migrated" : "live",
    { interval: interval as Parameters<typeof candleFixtureBody>[2]["interval"], from: bound("from"), to: bound("to"), limit: bound("limit") },
    Date.now(),
    { lagMs: 1_000 },
  );
  if (coin.symbol === busyChart && interval === "1h" && request.params.venue !== "blast_curve") {
    const whole = candleFixtureBody("venue", "migrated", { interval }, Date.now(), { lagMs: 1_000 });
    return json(forCoin(busyCandles(whole, bound("from"), bound("to")), coin));
  }
  return json(forCoin(body, coin));
}

/** The coin's one series over its curve and its pool, which the block above the trade panel counts. The fixture has the current side. */
function coinCandles(request: RouteRequest): Response {
  const coin = [...request.live.board.coins.values()].find((c) => c.coinType === request.params.coinType);
  if (!coin) return json({ error: { code: "not_found", message: "Unknown coin" } }, 404);
  const asked = request.url.searchParams.get("interval") ?? "1m";
  const graduated = coin.lane === "graduated";
  const { provenance, candles, migration } = candleFixtureBody(graduated ? "venue" : "curve", graduated ? "migrated" : "live",
    { interval: (INTERVALS.has(asked) ? asked : "1m") as Parameters<typeof candleFixtureBody>[2]["interval"], limit: Number(request.url.searchParams.get("limit") ?? 500) },
    Date.now(), { lagMs: 1_000 });
  return json({ provenance, interval: asked, candles, migration });
}

/** Fixture cursors are bound to their launch. Rebind the same row position at both boundaries. */
function rebind(cursor: string | null, from: string, to: string) {
  return cursor ? encodeCursor(activityCursor(to), [], decodeCursor(cursor, activityCursor(from)).tie) : null;
}

function launchRewards(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.launchId ?? "");
  if (!coin) return json({}, 404);
  return json(forCoin(launchRewardsBody(coin.lane === "graduated" ? "migrated" : "live", Date.now(), 1_000), coin));
}

function launchActivity(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.launchId ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown launch" } }, 404);
  const body = classifiedActivityBody(
    coin.lane === "graduated" ? "migrated" : "live",
    {
      cursor: rebind(request.url.searchParams.get("cursor"), launchIdOf(coin.n), COIN_FIXTURE.launchId),
      limit: Number(request.url.searchParams.get("limit") ?? 50),
      walletLabels: request.url.searchParams.get("wallet_labels") === "true",
      tradeFees: request.url.searchParams.get("trade_fees") === "true",
      labelReasons: request.url.searchParams.get("label_reasons") === "true",
      volumeUsd: request.url.searchParams.get("volume_usd") === "true",
      busy: coin.symbol === POOL_COIN,
    },
    Date.now(),
    1_000,
  );
  return json({ ...forCoin(body, coin), next_cursor: rebind(typeof body.next_cursor === "string" ? body.next_cursor : null, COIN_FIXTURE.launchId, launchIdOf(coin.n)) });
}

/** A venue pool's or a coin's completed trades, the graduated tape's own source. */
function poolTrades(request: RouteRequest): Response {
  const { pool, coinType } = request.params;
  const coin = pool ? coinByLaunch(request, pool) : [...request.live.board.coins.values()].find((c) => c.coinType === coinType);
  if (!coin) return json({ error: { code: "not_found", message: "Unknown pool" } }, 404);
  const limit = Number(request.url.searchParams.get("limit") ?? "50");
  if (coin.symbol === busyChart) {
    const { provenance } = forCoin(venueTradesBody({ before: null, limit: 1 }, Date.now(), 1_000), coin);
    const before = Number(request.url.searchParams.get("before")?.split(":")[0] ?? Infinity);
    const least = Number(request.url.searchParams.get("min_usd") ?? 0);
    const trades = busyTrades(coin).filter((trade) => trade.checkpoint < before && Number(trade.volume_usd) >= least);
    return pool ? json({ provenance, trades: trades.slice(0, limit) }) : json({ provenance, trades, searched_to: null });
  }
  const most = Number.isFinite(limit) ? limit : 50;
  const { provenance, trades } = tradesBody(coin, most, Date.now(), 1_000) as unknown as { provenance: { checkpoint: number }; trades: WireTrade[] };
  const mine = sent.get(coin.n) ?? [];
  // Live reads the curve a coin has left too: these trades are all its pool's.
  const left = coin.lane === "graduated" && request.params.venue === "blast_curve";
  return json({ provenance: { ...provenance, checkpoint: Math.max(provenance.checkpoint, mine[0]?.checkpoint ?? 0) }, trades: left ? [] : [...mine, ...trades].slice(0, most) });
}

/** Loopback only. Page the seed board's holder count with stable, distinct addresses. */
function holders(request: RouteRequest): Response {
  const params = request.url.searchParams;
  const coin = [...request.live.board.coins.values()].find(c => c.coinType === params.get("coin"));
  if (!coin) return json({}, 404);
  const count = request.live.board.stats.get(coin.n)?.holders ?? 0;
  const after = Number(params.get("after_rank") ?? 0);
  const limit = Number(params.get("limit") ?? HOME_HOLDERS_DEFAULT);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(after) || after < 0 || after > 999) return json({}, 400);
  const now = Date.now();
  const page: HomeHoldersPage = {
    coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null,
    as_of: { checkpoint: 100, timestamp_ms: now - 1000, lag_ms: 1000 },
    holders: Array.from({ length: Math.min(limit, Math.max(0, count - after)) }, (_, index) => {
      const rank = after + index + 1;
      const address = "0x" + (coin.n * 1000 + rank).toString(16).padStart(64, "a");
      return {
        actor: { type: "address", address, short: address.slice(0, 6) + "…" + address.slice(-4) },
        balance: String(Math.floor(7_000_000_000_000 / rank)), share_bps: Math.floor(70 / rank),
        value_usd: null, average_buy_usd: null, average_entry_usd: null, why: null,
        basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null,
      };
    }),
  };
  return json({ ...page,
    ...(params.has("after_rank") && { next_rank: after + limit < count ? after + limit : null }),
    ...(params.has("insights") && { insights: { through_ms: now, buyers_today: null, public_traders: [] } }),
  });
}

export function coinMarketRoutes(): Route[] {
  return [
    { method: "GET", path: "/api/social/home/holders", handle: holders },
    { method: "GET", path: TRADER_PROFILES_PATH, handle: traderProfiles },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool", handle: pool },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/candles", handle: poolCandles },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/trades", handle: poolTrades },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType/candles", handle: coinCandles },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType/trades", handle: poolTrades },
    { method: "GET", path: "/internal/public-read/api/v1/market/launches/:launchId/rewards", handle: launchRewards },
    { method: "GET", path: "/internal/public-read/api/v1/market/launches/:launchId/activity", handle: launchActivity },
  ];
}
