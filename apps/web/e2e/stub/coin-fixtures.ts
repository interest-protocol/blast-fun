/**
 * What the coin page's reads and its market's reads both need: the fixture coin's identifiers
 * paired with a board coin's, and the rewrite that swaps one for the other.
 *
 * Its own module because both sides need it. Keeping it in either one made the two import each
 * other, which runs only because the declarations are hoisted and breaks the day one of them grows
 * a top-level constant that the other reads.
 */
import { COIN_FIXTURE } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { coinTypeOf, launchIdOf, POOL_COIN, type BoardCoin } from "./board.ts";

/** The fixture coin's own ticker and name, which every board coin's are written over. */
const FIXTURE_SYMBOL = "FROGGY";
const FIXTURE_NAME = "Froggy";

/** The deployment the stub's reads are stamped with (`wireProvenance`), which the page must expect. */
export const FIXTURE_DEPLOYMENT = "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c";

/** This coin's venue pool, the one its committed migration opened. Its own, as its launch id is. */
export function venuePoolOf(n: number): string {
  return `0x${(n + 40_000).toString(16).padStart(64, "0")}`;
}

/**
 * The fixture's identifiers, paired with this coin's. Every read of this coin -- its page, its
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
    ["A frog that kept its launch page through every lifecycle.", coin.symbol === POOL_COIN
      ? "August is a community coin for people who wish summer lasted all year."
      : coin.name + " is a community coin on Sui."],
  ];
}

/** Every string in `value` with each pairing applied, in order. */
export function rewrite(value: unknown, from: readonly (readonly [string, string])[]): unknown {
  if (typeof value === "string") {
    let next = value;
    for (const [before, after] of from) next = next.split(before).join(after);
    return next;
  }
  if (Array.isArray(value)) return value.map((entry) => rewrite(entry, from));
  if (value instanceof Uint8Array || typeof value !== "object" || value === null) return value;
  // An absent field is dropped, not carried as `undefined`: the wire has no undefined and refuses it.
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, rewrite(entry, from)]),
  );
}
