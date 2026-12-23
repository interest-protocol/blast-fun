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
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { coinScreenFixture } from "../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { launchIdOf, PRESALE, type BoardCoin } from "./board.ts";
import { coinRewrites, FIXTURE_DEPLOYMENT, rewrite } from "./coin-fixtures.ts";
import { homeCoin } from "./reads.ts";
import { json, type Route, type RouteRequest } from "./route.ts";

/** The window `socialHomeCoinsPath` leaves out of the query, as the contract's default. */
const DEFAULT_WINDOW = "24h";

/** A launch whose curve has not migrated yet draws the bonding page; a graduated one draws the pool. */
const lifecycleOf = (coin: BoardCoin) => (coin.lane === "graduated" ? "migrated" : "live");

/** The board coin a coin type or presale id names, or null when the stub does not carry it. */
function coinByKey(request: RouteRequest, key: string): BoardCoin | null {
  for (const coin of request.live.board.coins.values()) {
    if (coin.coinType === key || coin.presale?.presaleId === key || launchIdOf(coin.n) === key) return coin;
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
    // Through the same builder Home's own route uses, not `board.row` raw. The raw row carries seven
    // fields the app's Home keeps to itself -- market_cap_usd, volume_usd, last_trade_ms,
    // progress_bps, known_deployer, hot, links -- and the published row is a strict object, so a
    // reply holding them is rejected whole. The coin page read one and got `isError` on every poll:
    // no liquidity, no buyers, no volume, a skeleton where each number belongs. Home was fine the
    // whole time, which is what kept it hidden.
    coins: found.flatMap(([, coin]) => (coin ? [homeCoin(request.live.board, coin, window, request.url)] : [])),
    missing: found.flatMap(([key, coin]) => (coin ? [] : [key])),
  });
}

export const MISSING_LAUNCH_ID = "0x" + "e".repeat(64);

/** A launch's older theses, as `GET /api/launchpad/theses` answers them. */
export function launchThesesAnswer(launchId: string | null, items: readonly unknown[] = []) {
  const now = Date.now();
  const provenance = { source: "replica", network: "mainnet", deployment: FIXTURE_DEPLOYMENT, checkpoint: 100, timestampMs: now - 1_000, observedAt: now, lagMs: 1_000 };
  return { launchId, theses: items.length > 0 ? { state: "available", data: { items, nextCursor: null }, provenance } : { state: "empty", provenance } };
}

export function coinPageRoutes(): Route[] {
  return [{ method: "GET", path: "/api/launchpad/theses", handle: ({ url }) => json(launchThesesAnswer(url.searchParams.get("launchId"))) }, { method: "GET", path: "/api/social/home/coins", handle: homeCoins }, {
    method: "GET", path: "/api/launchpad/coin-page/:key", async handle(request) {
      // Give a misplaced loading boundary time to commit a premature HTTP 200.
      const id = request.params.key;
      if (id === PRESALE.presaleId || id === MISSING_LAUNCH_ID) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const result = id === PRESALE.presaleId
          ? { kind: "presale", presaleId: id }
          : { read: { kind: "not-found" }, browserMarket: null, explorer: null };
        return new Response(encodeCoinWire(result), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
      }
      const coin = coinOf(request);
      const known = coin ? undefined : coreCoin(id ?? "");
      if (known) {
        const generic = { kind: "generic", coinType: known.coinType, name: known.name, symbol: known.symbol };
        return new Response(encodeCoinWire(generic), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
      }
      if (!coin) return json({ error: { code: "not_found", message: "No such coin." } }, 404);
      const launchId = launchIdOf(coin.n);
      const page = rewrite(coinScreenFixture(lifecycleOf(coin)), coinRewrites(coin));
      const transfer = {
        read: { kind: "coin", page },
        details: { tagline: "", links: [], cover: null },
        // The blast-infra origin the browser reads the plot, the tape and the holders through.
        // Null here is what made the page say "Launch activity couldn't load": without an origin
        // the slot is Unavailable by design, never empty.
        browserMarket: { expected: { network: "mainnet", deployment: FIXTURE_DEPLOYMENT } }, explorer: null,
      };
      const response = id === launchId ? transfer : { kind: "launch", coinType: coin.coinType, launchId, transfer };
      return new Response(encodeCoinWire(response), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  }];
}
