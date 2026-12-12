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
import { classifiedActivityBody, venueTradesBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts";
import { candleFixtureBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/chart-fixtures.ts";
import { curvePoolBody, venuePoolBody, wireProvenance } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { launchIdOf, type BoardCoin } from "./board.ts";
import { coinRewrites, rewrite } from "./coin-page.ts";
import { json, type Route, type RouteRequest } from "./route.ts";

/** The intervals the chart's chips offer; anything else falls back to a minute. */
const INTERVALS = new Set(["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);

/** This coin's venue pool, the one its committed migration opened. Its own, as its launch id is. */
export function venuePoolOf(n: number): string {
  return `0x${(n + 40_000).toString(16).padStart(64, "0")}`;
}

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
  return json(forCoin(body, coin));
}

/**
 * The launch's activity, the read the Trades and Holders tape is built on. Without it the whole card
 * reads "Launch activity couldn't load", which is what the page said before this existed.
 *
 * One page, never a cursor: the fixture encodes its `next_cursor` against the fixture's own launch
 * id, and the parser checks that cursor against the launch it asked about, so a second page would be
 * refused for a board coin. A tape long enough to scroll does not need one.
 */
function launchActivity(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.launchId ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown launch" } }, 404);
  const body = classifiedActivityBody(
    coin.lane === "graduated" ? "migrated" : "live",
    {
      cursor: null,
      limit: 100,
      walletLabels: request.url.searchParams.get("wallet_labels") === "true",
      tradeFees: request.url.searchParams.get("trade_fees") === "true",
    },
    Date.now(),
    1_000,
  );
  return json({ ...forCoin(body, coin), next_cursor: null });
}

/** A venue pool's completed trades, the graduated tape's own source. */
function poolTrades(request: RouteRequest): Response {
  const coin = coinByLaunch(request, request.params.pool ?? "");
  if (!coin) return json({ error: { code: "not_found", message: "Unknown pool" } }, 404);
  const limit = Number(request.url.searchParams.get("limit") ?? "50");
  return json(forCoin(venueTradesBody({ before: null, limit: Number.isFinite(limit) ? limit : 50 }, Date.now(), 1_000), coin));
}

export function coinMarketRoutes(): Route[] {
  return [
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool", handle: pool },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/candles", handle: poolCandles },
    { method: "GET", path: "/internal/public-read/api/v1/market/pools/:venue/:pool/trades", handle: poolTrades },
    { method: "GET", path: "/internal/public-read/api/v1/market/launches/:launchId/activity", handle: launchActivity },
  ];
}
