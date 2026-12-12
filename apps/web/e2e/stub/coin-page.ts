/**
 * The coin page's own read, answered from the same fixtures the unit tests use.
 *
 * Until this existed the stub served Home but not the page a Home row links to, so no coin page
 * could be opened or captured anywhere but a deployment -- the one screen whose data cases (bonding,
 * graduated, no icon, and the fee states) most need a picture before the UI is judged.
 *
 * The fixture is one coin, FROGGY. Every board coin's identifiers are written over it, so a row on
 * Home opens its own page rather than a fixture that contradicts the row the reader just clicked.
 */
import { encodeCoinWire } from "@blast/core/modules/launchpad-coin/wire.ts";
import { COIN_FIXTURE } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { coinScreenFixture } from "../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { coinTypeOf, launchIdOf, type BoardCoin } from "./board.ts";
import { venuePoolOf } from "./coin-market.ts";
import { json, type Route, type RouteRequest } from "./route.ts";

/** The window `socialHomeCoinsPath` leaves out of the query, as the contract's default. */
const DEFAULT_WINDOW = "24h";

/**
 * The fixture's own identifiers, paired with this coin's. Every read of this coin -- its page, its
 * pools, its candles, its tape -- is rewritten through the same table, so the plot and the trades
 * answer about the coin whose row the reader clicked.
 *
 * Longest first: the coin type carries the ticker inside it, and must be rewritten whole before the
 * bare ticker is, or the type's struct name is replaced twice.
 */
export function coinRewrites(coin: BoardCoin): readonly (readonly [string, string])[] {
  return [
    [COIN_FIXTURE.launchId, launchIdOf(coin.n)],
    [COIN_FIXTURE.venuePoolId, venuePoolOf(coin.n)],
    [COIN_FIXTURE.coinType, coinTypeOf(coin.n, coin.symbol)],
    [FIXTURE_SYMBOL, coin.symbol],
    [FIXTURE_NAME, coin.name],
  ];
}

/** The deployment the stub's reads are stamped with (`wireProvenance`), which the page must expect. */
const FIXTURE_DEPLOYMENT = "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c";

/** The fixture coin's own ticker and name, which every board coin's are written over. */
const FIXTURE_SYMBOL = "FROGGY";
const FIXTURE_NAME = "Froggy";

/** A launch whose curve has not migrated yet draws the bonding page; a graduated one draws the pool. */
const lifecycleOf = (coin: BoardCoin) => (coin.lane === "graduated" ? "migrated" : "live");

/**
 * The fixture's identifiers, rewritten to this coin's. Pool keys carry the launch id inside them
 * (`blast_curve:<id>`), so replacing the id as a substring carries them along; the ticker rides in
 * the coin type's own struct name for the same reason.
 */
export function rewrite(value: unknown, from: readonly (readonly [string, string])[]): unknown {
  if (typeof value === "string") {
    let next = value;
    for (const [before, after] of from) next = next.split(before).join(after);
    return next;
  }
  if (Array.isArray(value)) return value.map((each) => rewrite(each, from));
  if (value instanceof Uint8Array || typeof value !== "object" || value === null) return value;
  // An absent field is dropped, not carried as `undefined`: the wire has no undefined and refuses it.
  return Object.fromEntries(Object.entries(value)
    .filter(([, each]) => each !== undefined)
    .map(([key, each]) => [key, rewrite(each, from)]));
}

/** The board coin a read names: by its Move type, or by a finished sale's id. */
function coinByKey(request: RouteRequest, key: string): BoardCoin | null {
  for (const coin of request.live.board.coins.values()) {
    if (coin.coinType === key || coin.presale?.presaleId === key) return coin;
  }
  return null;
}

/** The board coin a `/coin/<coinType>` read is for, by the type Home linked to. */
const coinOf = (request: RouteRequest) => coinByKey(request, request.params.key ?? "");

/**
 * The live figures the coin page reads for one coin -- market cap, 24h volume, holders, and the
 * window's buyers and sellers. It is the same row Home's lanes are built from, so a coin's page and
 * its row on Home cannot disagree, which is the whole point of reading it here.
 */
function homeCoins(request: RouteRequest): Response {
  const keys = request.url.searchParams.getAll("presale");
  const window = request.url.searchParams.get("window") ?? DEFAULT_WINDOW;
  const found = keys.map((key) => [key, coinByKey(request, key)] as const);
  const clock = Date.now();
  return json({
    window,
    clock_ms: clock,
    as_of: { checkpoint: 100, timestamp_ms: clock - 1_000, lag_ms: 1_000 },
    coins: found.flatMap(([, coin]) => (coin ? [request.live.board.row(coin.n, window, true, true)] : [])),
    missing: found.flatMap(([key, coin]) => (coin ? [] : [key])),
  });
}

export function coinPageRoutes(): Route[] {
  return [{ method: "GET", path: "/api/social/home/coins", handle: homeCoins }, {
    method: "GET", path: "/api/launchpad/coin-page/:key", handle(request) {
      const coin = coinOf(request);
      if (!coin) return json({ error: { code: "not_found", message: "No such coin." } }, 404);
      const launchId = launchIdOf(coin.n);
      const page = rewrite(coinScreenFixture(lifecycleOf(coin)), coinRewrites(coin));
      return new Response(encodeCoinWire({
        kind: "launch", coinType: coin.coinType, launchId,
        transfer: {
          read: { kind: "coin", page },
          details: { tagline: `${coin.name} on the stub`, links: [], cover: null },
          // The blast-infra origin the browser reads the plot, the tape and the holders through.
          // Null here is what made the page say "Launch activity couldn't load": without an origin
          // the slot is Unavailable by design, never empty.
          browserMarket: { expected: { network: "mainnet", deployment: FIXTURE_DEPLOYMENT } }, explorer: null,
        },
      }), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  }];
}
