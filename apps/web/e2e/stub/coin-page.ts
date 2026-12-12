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
import { coinScreenFixture } from "../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { launchIdOf, type BoardCoin } from "./board.ts";
import { coinRewrites, FIXTURE_DEPLOYMENT, rewrite } from "./coin-fixtures.ts";
import { json, type Route, type RouteRequest } from "./route.ts";

/** The window `socialHomeCoinsPath` leaves out of the query, as the contract's default. */
const DEFAULT_WINDOW = "24h";

/** A launch whose curve has not migrated yet draws the bonding page; a graduated one draws the pool. */
const lifecycleOf = (coin: BoardCoin) => (coin.lane === "graduated" ? "migrated" : "live");

/** The board coin a coin type or presale id names, or null when the stub does not carry it. */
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
