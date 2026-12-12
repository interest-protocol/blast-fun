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
import { json, type Route, type RouteRequest } from "./route.ts";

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
function rewrite(value: unknown, from: readonly (readonly [string, string])[]): unknown {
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

/** The board coin a `/coin/<coinType>` read is for, by the type Home linked to. */
function coinOf(request: RouteRequest): BoardCoin | null {
  for (const coin of request.live.board.coins.values()) if (coin.coinType === request.params.key) return coin;
  return null;
}

export function coinPageRoutes(): Route[] {
  return [{
    method: "GET", path: "/api/launchpad/coin-page/:key", handle(request) {
      const coin = coinOf(request);
      if (!coin) return json({ error: { code: "not_found", message: "No such coin." } }, 404);
      const launchId = launchIdOf(coin.n);
      // Longest first: the coin type carries the ticker inside it, and must be rewritten whole
      // before the bare ticker is, or the type's struct name is replaced twice.
      const page = rewrite(coinScreenFixture(lifecycleOf(coin)), [
        [COIN_FIXTURE.launchId, launchId],
        [COIN_FIXTURE.coinType, coinTypeOf(coin.n, coin.symbol)],
        [FIXTURE_SYMBOL, coin.symbol],
        [FIXTURE_NAME, coin.name],
      ]);
      return new Response(encodeCoinWire({
        kind: "launch", coinType: coin.coinType, launchId,
        transfer: {
          read: { kind: "coin", page },
          details: { tagline: `${coin.name} on the stub`, links: [], cover: null },
          browserMarket: null, explorer: null,
        },
      }), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  }];
}
