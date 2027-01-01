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
import { readFileSync } from "node:fs";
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
import { json, sessionOf, unauthorized, type Route, type RouteRequest } from "./route.ts";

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

let curveTrades = 0;
/** A buy on the coin's curve that left `reserves`, as the live line sends it: the trade, and the curve after it. */
export function nextCurveTrade(coin: BoardCoin, now: number, reserves: { meme_reserve: string; quote_reserve: string }) {
  const { pool: summary } = forCoin(curvePoolBody("live", now, 1_000), coin) as unknown as { pool: { pool_key: string; inputs: object } };
  const last = nextPoolTrade(coin, now, { side: "buy", trader: busyWallet(1), volume_usd: "100" });
  const checkpoint = last.checkpoint + (curveTrades += 1), cursor = `${checkpoint}:0:0:0`;
  const trade = { ...last, checkpoint, cursor, pool_key: summary.pool_key, venue: "blast_curve", kind: "buy", venue_swap: null };
  return { trade, summary: { ...summary, inputs: { ...summary.inputs, ...reserves }, last_trade_cursor: cursor } };
}

const busyWallet = (index: number) => `0x${index.toString(16).padStart(64, "0")}`;
/** The busy chart's traders with a profile, by wallet: the first ten have a picture, the others the drawn default. The other 11 wallets have no name. */
export const BUSY_PEOPLE = new Map(([[2, "mika"], [3, "tidepool"], [5, "juno_k"], [6, "the_longest_name_yet"], [9, "sol_and_sea"], [11, "pepper"], [14, "nightowl"], [17, "rui"], [20, "goldie"], [23, "kato"], [12, "blobfish"], [15, "zed"], [18, "marble"], [21, "ferro"]] as const)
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

/** The coin's trades as blast-infra's own list has them: what its other reads answer, and 300 older ones that only this one has. */
function padTrades(coin: BoardCoin) {
  const recent = (coin.symbol === busyChart ? busyTrades(coin) : [...sent.get(coin.n) ?? [], ...tradesBody(coin, 200, Date.now(), 1_000).trades]) as unknown as WireTrade[];
  const oldest = recent.at(-1)!, place = String(oldest.cursor).split(":").map(Number);
  const older = Array.from({ length: 300 }, (_, at) => ({
    ...oldest, ...amountsFor(oldest, 5 + (at * 53) % 1_900), cursor: `${place[0]! - at - 1}:0:0:0`, timestamp_ms: Number(oldest.timestamp_ms) - (at + 1) * 9 * 60_000, digest: String(oldest.digest),
    side: at % 3 ? "buy" : "sell", trader: busyWallet(at % 40 + 1), volume_usd: String(5 + (at * 53) % 1_900),
  } as WireTrade));
  const held: PadHoldings = new Map();
  return [...recent, ...older].reverse().map((row) => padTrade(coin, row, held)).reverse();
}

type PadHoldings = Map<string, { atoms: bigint; traded: boolean }>;
const padTradeLabels = (trader: string, usd: number) => PAD_LABELS[Number(BigInt(trader) % 1000n)] ? [PAD_LABELS[Number(BigInt(trader) % 1000n)]!] : usd > 1_700 ? ["whale"] : [];

/** One trade with what it was to its wallet, which `held` keeps up with. */
function padTrade(coin: BoardCoin, row: WireTrade, held: PadHoldings) {
  const trader = String(row.trader), was = held.get(trader) ?? { atoms: 0n, traded: false }, coins = BigInt(String(row.meme_amount)), buys = row.side === "buy";
  const sold = coins < was.atoms ? coins : was.atoms, atoms = buys ? was.atoms + coins : was.atoms - sold;
  const opens = was.traded ? "buy_back" : "first_buy", ends = atoms ? "sell_part" : "sell_all";
  held.set(trader, { atoms, traded: true });
  const usd = Number(row.volume_usd);
  return {
    cursor: String(row.cursor).split(":").slice(0, 3).join("-"), launch_id: launchIdOf(coin.n), timestamp_ms: row.timestamp_ms, digest: row.digest, venue: coin.lane === "graduated" ? "bluefin" : "curve",
    trader, side: row.side, quote_amount: row.quote_amount, coin_amount: row.meme_amount, fee: "0", price: row.price, amount_usd: usd.toFixed(6), market_cap_usd: null,
    labels: padTradeLabels(trader, usd),
    action: buys ? (was.atoms ? "buy_more" : opens) : was.atoms ? ends : null, sold_bps: buys || !was.atoms ? null : String(sold * 10_000n / was.atoms),
    held: String(atoms), gain_usd: buys || !was.atoms ? null : (usd * .2 - 20).toFixed(2), realized_usd: "0", history_known: true,
  };
}

function padTradeList(only?: ReadonlySet<string>) {
  return (request: RouteRequest): Response => {
    const coin = coinByLaunch(request, request.params.launchId ?? "");
    if (!coin) return json({ error: { code: "not_found", message: "Unknown coin" } }, 404);
    const asked = request.url.searchParams, limit = Number(asked.get("limit") ?? 50);
    const number = (name: string, usual: number) => Number(asked.get(name)?.split("-")[0] ?? usual), is = (name: string, value: unknown) => !asked.has(name) || asked.get(name) === value;
    const found = padTrades(coin).filter((row) => !only || only.has(row.trader)).filter((row) => is("side", row.side) && is("trader", row.trader) && (!asked.has("label") || row.labels.includes(asked.get("label")!)))
      .filter((row) => Number(row.cursor.split("-")[0]) < number("before", Infinity) && Number(row.amount_usd) >= number("min_usd", 0))
      .filter(({ timestamp_ms: at }) => Number(at) >= number("from", 0) && Number(at) <= number("to", Infinity));
    const page = found.slice(0, limit);
    return json({ ...stamped({}), trades: page, next_before: found.length > limit ? page.at(-1)!.cursor : null });
  };
}

type PadKind = "sent" | "gone" | "sold" | "held";
/** Every ninth was sent its coins, every seventh sold all, every fourth sold some. */
const padKind = (at: number): PadKind => at % 9 === 0 ? "sent" : at % 7 === 0 ? "gone" : at % 4 === 0 ? "sold" : "held";
/** What each kind sold for each dollar it paid, and the part of its coins it still has. */
const PAD_SOLD: Readonly<Record<PadKind, (at: number) => number>> = { sent: () => 0, gone: at => .6 + at % 5 / 4, sold: () => .4, held: () => 0 };
const PAD_HELD: Readonly<Record<PadKind, number>> = { sent: 10_000, gone: 0, sold: 6_000, held: 10_000 };
const PAD_LABELS: Readonly<Record<number, string>> = { 2: "dev", 5: "sniper" };
/** Whom the signed-in viewer follows, among the busy chart's traders. */
const PAD_FOLLOWED: ReadonlySet<string> = new Set([3, 9, 14, 23].map(busyWallet));
const lastAction = (kind: PadKind, at: number) => ({ sent: null, gone: "sell_all", sold: "sell_part", held: at % 3 ? "first_buy" : "buy_more" })[kind];

function padTraded(kind: PadKind, at: number, value: number, cap: number, now: number) {
  if (kind === "sent") return { bought: "0", bought_usd: "0", sold_usd: "0", profit_usd: value.toFixed(2), profit_bps: null, avg_buy_market_cap_usd: null, avg_sell_market_cap_usd: null, last_action: null, last_action_ms: null };
  const bought = value * (.3 + (at * 37 % 100) / 60) + 12, sold = bought * PAD_SOLD[kind](at), buyCap = cap * (.2 + (at * 13 % 70) / 80);
  const profit = (PAD_HELD[kind] && value) + sold - bought;
  return {
    bought: "5000000", bought_usd: bought.toFixed(2), sold_usd: sold.toFixed(2), profit_usd: profit.toFixed(2), profit_bps: String(Math.round(profit / bought * 10_000)),
    avg_buy_market_cap_usd: buyCap.toFixed(2), avg_sell_market_cap_usd: sold ? (buyCap * 1.4).toFixed(2) : null, last_action: lastAction(kind, at), last_action_ms: now - (at * 47 % 900) * 60_000,
  };
}

const forViewer = (handle: Route["handle"]): Route["handle"] => (r) => sessionOf(r) ? handle(r) : unauthorized();

/** The people of a launch as blast-infra's own lists have them: every order and filter works on all of them. */
function padPeople(coin: BoardCoin, count: number, cap: number, now: number) {
  return Array.from({ length: count }, (_, index) => {
    const at = index + 1, kind = padKind(at), share = Math.floor(1_900 / (at + 1)), value = cap * share / 10_000, held = kind === "gone" ? 0 : share;
    return {
      ...padTraded(kind, at, value, cap, now), address: BUSY_PEOPLE.has(busyWallet(at)) ? busyWallet(at) : "0x" + (coin.n * 1000 + at).toString(16).padStart(8, "9") + "c4".repeat(28),
      balance: String(held * 100_000_000_000), share_bps: String(held), value_usd: (cap * held / 10_000).toFixed(2), held_bps: String(PAD_HELD[kind]),
      held_since_ms: now - (at % 11) * 24 * HOUR - at * 60_000, labels: PAD_LABELS[at] ? [PAD_LABELS[at]] : [], history_known: at % 13 !== 0, service: null,
      trend: kind === "sold" || kind === "gone" ? "selling" : at % 3 ? "holding" : "buying",
    };
  });
}

const HOLDER_ORDER: Readonly<Record<string, string>> = { value: "value_usd", profit: "profit_usd", bought: "bought_usd", sold: "sold_usd", avg_buy: "avg_buy_market_cap_usd", held_since: "held_since_ms", last_action: "last_action_ms" };

function padList(list: "holders" | "traders", only?: ReadonlySet<string>) {
  return (request: RouteRequest): Response => {
    const coin = coinByLaunch(request, request.params.launchId ?? "");
    if (!coin) return json({ error: { code: "not_found", message: "Unknown coin" } }, 404);
    const asked = request.url.searchParams, now = Date.now(), stats = request.live.board.stats.get(coin.n)!;
    const by = HOLDER_ORDER[asked.get("sort") ?? (list === "holders" ? "value" : "profit")] ?? "value_usd", way = asked.get("order") === "asc" ? 1 : -1;
    const offset = Number(asked.get("offset") ?? 0), limit = Number(asked.get("limit") ?? 50), pnl = asked.get("pnl");
    const rows = padPeople(coin, Math.min(stats.holders, 400), stats.cap, now)
      .filter(row => list === "traders" ? Number(row.bought) > 0 : row.balance !== "0")
      .filter(row => !pnl || (row.profit_bps !== null && (pnl === "profit" ? Number(row.profit_usd) > 0 : Number(row.profit_usd) < 0)))
      .filter(row => !asked.has("trend") || row.trend === asked.get("trend"))
      .map(row => ({ row, figure: (row as unknown as Record<string, string | number | null>)[by] }))
      .sort((a, b) => a.figure === null || b.figure === null ? Number(a.figure === null) - Number(b.figure === null) : (Number(a.figure) - Number(b.figure)) * way)
      .map(({ row }, index) => list === "traders" ? { ...row, rank: index + 1 } : row)
      .filter(({ address, labels }) => (!only || only.has(address)) && (!asked.has("label") || labels.includes(asked.get("label")!)));
    const wallet = asked.get("wallet");
    return json({ ...stamped({}), total: rows.length, next_offset: offset + limit < rows.length ? offset + limit : null, [list]: rows.slice(offset, offset + limit),
      ...(list === "traders" && { wallet: rows.find(row => row.address === wallet) ?? null }) });
  };
}

const LINKS = JSON.parse(readFileSync(new URL("../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/links.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;
/** Holders who keep sending to each other, by their places: the first group reaches past the list's first page. */
const PAD_OWNERS = [[3, 10, 24, 80], [6, 11]] as const;

/** The coin's wallet map, over the same people as its list of holders. */
function coinLinks(request: RouteRequest): Response {
  const coin = [...request.live.board.coins.values()].find(({ coinType }) => coinType === request.params.coinType);
  if (!coin) return json({ error: { code: "not_found", message: "Unknown coin" } }, 404);
  const { holders: count, cap } = request.live.board.stats.get(coin.n)!, people = padPeople(coin, Math.min(count, 400), cap, Date.now());
  const groups = PAD_OWNERS.map(group => group.flatMap(at => people[at - 1] ?? [])).filter(group => group.length > 1);
  const total = (group: typeof people) => { const share = group.reduce((sum, row) => sum + Number(row.share_bps), 0); return { balance: String(share * 100_000_000_000), share_bps: String(share) }; };
  const held = people.filter(row => row.balance !== "0").slice(0, 200);
  const proof = { digest: null, checkpoint: 326100050, tx_slot: 7 };
  return json({
    ...LINKS, coin: coin.coinType, live_supply: "1000000000000000", linked_share_bps: total(groups.flat()).share_bps, linked_clusters: groups.length,
    coverage: { holders: held.length, changes_per_holder: 2_000, dust_floor: "1000000000" },
    holders: held.map(row => { const cluster = groups.findIndex(group => group.includes(row)); return { address: row.address, balance: row.balance, share_bps: row.share_bps, cluster: cluster < 0 ? null : cluster, bundled: false }; }),
    clusters: groups.map((group, id) => ({ id, members: group.map(({ address }) => address), ...total(group), grade: "strong", bought_meme: "400000000000000", bought_quote: "2100000000000", sold_meme: "76000000000000", sold_bps: "1900" })),
    links: groups.flatMap(([first, ...others]) => others.map(({ address }) => ({ kind: "transfer", from: first!.address, to: address, count: 3, amount: "120000000000000", first: proof, last: { ...proof, checkpoint: 326100410 } }))),
  });
}

function padWallet(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.launchId ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown coin" } }, 404);
  const { holders: count, cap } = request.live.board.stats.get(coin.n)!;
  // The dev kept a little and sold none.
  if (request.params.address === COIN_FIXTURE.creator) return json(stamped({ wallet: { ...padPeople(coin, 1, cap, Date.now())[0]!, address: COIN_FIXTURE.creator, balance: "400000000000", share_bps: "4", sold_usd: "0", labels: ["dev"] } }));
  return json(stamped({ wallet: padPeople(coin, Math.min(count, 400), cap, Date.now()).find(({ address }) => address === request.params.address) ?? null }));
}

/** The busy coin's dev made four others. Each later one is older, and got less far. */
const PAD_DEV_COINS = [
  { symbol: "NAP", days: 34, status: "graduated", cap: 412_000, high: 1_100_000, dev: { status: "holds", sold_bps: "0", sellAfter: null } },
  { symbol: "FROGE", days: 61, status: "bonding", cap: 3_100, high: 18_000, dev: { status: "sold_all", sold_bps: "10000", sellAfter: .4 } },
  { symbol: "BEANS", days: 95, status: "bonding", cap: 2_400, high: 9_600, dev: { status: "sold_all", sold_bps: "10000", sellAfter: 1.5 } },
  { symbol: "SOCKS", days: 210, status: "bonding", cap: 1_900, high: 4_200, dev: { status: "sold_part", sold_bps: "4444", sellAfter: 9 } },
] as const;

/** Every coin a wallet launched: this board's own busy coin and the four above, for its dev alone. */
function padCoins(request: RouteRequest): Response {
  const now = Date.now(), busy = [...request.live.board.coins.values()].find(coin => coin.symbol === POOL_COIN);
  if (!busy || request.url.searchParams.get("creator") !== COIN_FIXTURE.creator) return json(stamped({ coins: [], next_offset: null }));
  const cap = request.live.board.stats.get(busy.n)!.cap;
  const others = PAD_DEV_COINS.map(({ symbol, days, status, cap, high, dev: { sellAfter, ...dev } }, i) => ({
    pad: "blast", launch_id: "0x" + String(70 + i).padStart(64, "0"), coin_type: `0x${String(70 + i).padStart(64, "0")}::${symbol.toLowerCase()}::${symbol}`, symbol, name: symbol, icon_url: null, status,
    launched_ms: now - days * 24 * HOUR, market_cap_usd: cap.toFixed(2), ath_market_cap_usd: high.toFixed(2),
    dev: { ...dev, share_bps: dev.status === "sold_all" ? "0" : "120", last_sell_ms: sellAfter === null ? null : Math.round(now - (days - sellAfter) * 24 * HOUR) },
  }));
  return json(stamped({ next_offset: null, coins: [{
    pad: "blast", launch_id: launchIdOf(busy.n), coin_type: busy.coinType, symbol: busy.symbol, name: busy.name, icon_url: null, status: "graduated", launched_ms: now - 15 * 24 * HOUR,
    market_cap_usd: cap.toFixed(2), ath_market_cap_usd: (cap * 2).toFixed(2), dev: { status: "holds", sold_bps: "0", share_bps: "4", last_sell_ms: null },
  }, ...others] }));
}

export function coinMarketRoutes(): Route[] {
  return [
    { method: "GET", path: "/internal/public-read/api/v1/market/pads/coins", handle: padCoins },
    { method: "GET", path: "/internal/public-read/api/v1/market/pads/coins/:launchId/holders", handle: padList("holders") },
    { method: "GET", path: "/internal/public-read/api/v1/market/pads/coins/:launchId/traders", handle: padList("traders") },
    { method: "GET", path: "/internal/public-read/api/v1/market/pads/coins/:launchId/wallets/:address", handle: padWallet },
    { method: "GET", path: "/internal/public-read/api/v1/market/pads/coins/:launchId/trades", handle: padTradeList() },
    { method: "GET", path: "/api/social/me/following/pads/coins/:launchId/trades", handle: forViewer(padTradeList(PAD_FOLLOWED)) },
    { method: "GET", path: "/api/social/me/following/pads/coins/:launchId/holders", handle: forViewer(padList("holders", PAD_FOLLOWED)) },
    { method: "GET", path: "/api/social/me/following/pads/coins/:launchId/traders", handle: forViewer(padList("traders", PAD_FOLLOWED)) },
    { method: "GET", path: "/api/social/home/holders", handle: holders },
    { method: "GET", path: TRADER_PROFILES_PATH, handle: traderProfiles },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool", handle: pool },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/candles", handle: poolCandles },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/trades", handle: poolTrades },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType/candles", handle: coinCandles },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType/trades", handle: poolTrades },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType/links", handle: coinLinks },
    { method: "GET", path: "/internal/public-read/api/v1/market/launches/:launchId/rewards", handle: launchRewards },
    { method: "GET", path: "/internal/public-read/api/v1/market/launches/:launchId/activity", handle: launchActivity },
  ];
}
