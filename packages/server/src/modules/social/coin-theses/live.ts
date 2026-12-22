import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { COIN_THESIS_CHANGE_PCT_MAX, type CoinThesisLive } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { walletsDigest } from "./stamp.ts";

/**
 * $1 authors and $2 their wallets (parallel arrays), $3 the coin: per author, whether every wallet is synced and
 * what they hold of the coin now, in one grouped statement. A wallet with no `wallet_sync` row is not ready.
 */
export const LIVE_SQL = `SELECT w.author, bool_and(s.status IS NOT DISTINCT FROM 'ready') AS ready, coalesce(sum(b.balance), 0)::text AS balance
  FROM (SELECT DISTINCT author, owner FROM unnest($1::text[], $2::text[]) AS u(author, owner)) w
  LEFT JOIN chain_read_v1.wallet_sync s ON s.owner = w.owner
  LEFT JOIN chain_read_v1.wallet_balances b ON b.owner = w.owner AND b.coin_type = $3
  GROUP BY w.author`;
assertChainReadThroughViews(LIVE_SQL);

/** An author's position now: null while any wallet syncs (or none is shared). */
export type LivePosition = Readonly<{ balance: string; digest: string }> | null;

/** Inside this share of the stamped balance, either way, the author still holds. */
const STILL_HOLDS_PCT = 5n;

/**
 * The live line of a stamp against the author's position now: nothing while the wallets sync; `wallets_changed`
 * when the shared set differs from the stamped one (the list shows no position then, so it never asks); for a
 * stamp above 0, `exited` at 0, `still_holds` inside 5%, else `sold` or `added` with the floored percentage (at most 9,999); for a stamp of 0, `back_in` once they hold. Sold and exited
 * are read from the balance, so a transfer to a wallet outside the set reads as a sale.
 */
export function liveLineOf(stamp: Readonly<{ balance_atoms: string; wallets_digest: string | null }>, now: LivePosition): CoinThesisLive | null {
  if (now === null) return null;
  if (now.digest !== stamp.wallets_digest) return { state: "wallets_changed" };
  const before = BigInt(stamp.balance_atoms);
  const after = BigInt(now.balance);
  if (before === 0n) return after > 0n ? { state: "back_in" } : null;
  if (after === 0n) return { state: "exited" };
  const moved = after > before ? after - before : before - after;
  if (moved * 100n < STILL_HOLDS_PCT * before) return { state: "still_holds" };
  return { state: after < before ? "sold" : "added", change_pct: Math.min(Number((moved * 100n) / before), COIN_THESIS_CHANGE_PCT_MAX) };
}

/** Each author's position now (`LIVE_SQL`) over their current shared wallets, keyed by account id. */
export async function readLivePositions(
  db: ReadableDatabase,
  walletsOf: ReadonlyMap<string, readonly string[]>,
  coinType: string,
): Promise<ReadonlyMap<string, LivePosition>> {
  const authors: string[] = [];
  const owners: string[] = [];
  for (const [author, wallets] of walletsOf) for (const wallet of wallets) {
    authors.push(author);
    owners.push(wallet);
  }
  const positions = new Map<string, LivePosition>([...walletsOf.keys()].map((author) => [author, null]));
  if (owners.length === 0) return positions;
  const { rows } = await db.read<{ author: string; ready: boolean; balance: string }>(LIVE_SQL, [authors, owners, coinType]);
  for (const row of rows) {
    if (row.ready) positions.set(row.author, { balance: row.balance, digest: walletsDigest(walletsOf.get(row.author)!) });
  }
  return positions;
}
