import { createHash } from "node:crypto";

import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { CoinThesisReason, CoinThesisStamp } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { isFreshPrice } from "@blast/core/modules/social/portfolio/read.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { COIN_SQL, chainSupplyOf, type CoinRow, type HoldersReadContext } from "@blast/server/modules/social/home/holders.ts";
import { COST_BASIS_ROWS_PER_WALLET } from "@blast/server/modules/social/portfolio/cost-basis.ts";

/** A listed coin's figures as a stamp takes them. */
export type ListedCoin = Readonly<{ coin_type: string; decimals: number; supply_atoms: string | null; price_usd: string | null }>;

/** The coin's row when it is listed (a tracked pool's coin, `tracked_pool_only` in the holders read's `COIN_SQL`), else `not_found`. */
export async function readListedCoinRow(db: ReadableDatabase, coinType: string): Promise<CoinRow> {
  const coin = (await db.read<CoinRow>(COIN_SQL, [coinType])).rows[0];
  if (!coin?.tracked_pool_only) throw new SocialRouteError("not_found");
  return coin;
}

/**
 * The listed coin's figures for a stamp. Supply is the index's, else the node's circulating supply from the shared
 * cached read (`chainSupplyOf`); the price only while fresh (`isFreshPrice`, 120 s).
 */
export async function readListedCoin(
  db: ReadableDatabase,
  coinType: string,
  context: Readonly<{ nowMs: number }> & Pick<HoldersReadContext, "trackedPoolMarket">,
): Promise<ListedCoin> {
  const coin = await readListedCoinRow(db, coinType);
  const supply = await chainSupplyOf(coin, context);
  const price = coin.price_usd !== null && coin.price_as_of_ms !== null ? { usd_price: coin.price_usd, as_of_ms: Number(coin.price_as_of_ms) } : undefined;
  return {
    coin_type: coin.coin_type,
    decimals: coin.sale_decimals,
    supply_atoms: supply !== null && /^[1-9][0-9]*$/.test(supply) ? supply : null,
    price_usd: isFreshPrice(price, context.nowMs) ? price.usd_price : null,
  };
}

/**
 * $1 wallets, $2 the coin: whether every wallet is synced and what they hold of the coin, in one statement.
 * A wallet with no `wallet_sync` row is not ready. The cut is the lowest wallet checkpoint and its time.
 * `wallet_balances` and not `coin_balances`: a tracked pool publishes only its largest holders there.
 */
export const STAMP_SQL = `SELECT coalesce(bool_and(s.status IS NOT DISTINCT FROM 'ready'), false) AS ready,
    min(s.checkpoint)::text AS as_of_checkpoint, min(s.timestamp_ms)::text AS as_of_ms,
    coalesce(sum(b.balance), 0)::text AS balance
  FROM (SELECT DISTINCT unnest($1::text[]) AS owner) w
  LEFT JOIN chain_read_v1.wallet_sync s ON s.owner = w.owner
  LEFT JOIN chain_read_v1.wallet_balances b ON b.owner = w.owner AND b.coin_type = $2`;
assertChainReadThroughViews(STAMP_SQL);

/**
 * $1 wallets, $2 the coin, $3 the trade kinds, $4 rows per wallet: each wallet's newest `$4 + 1` activity rows
 * (its `(actor, timestamp_ms DESC)` range), then whether any is a trade of the coin, and whether any wallet
 * filled the window (an older trade could be past it). Trades of any age and size count.
 */
export const TRADED_SQL = `SELECT coalesce(bool_or(r.traded), false) AS traded, coalesce(bool_or(r.capped), false) AS capped
  FROM (SELECT DISTINCT unnest($1::text[]) AS owner) w
  CROSS JOIN LATERAL (
    SELECT coalesce(bool_or(a.coin_type = $2 AND a.kind = ANY($3::text[])), false) AS traded, count(*) > $4::int AS capped
    FROM (SELECT a.coin_type, a.kind FROM chain_read_v1.activity a WHERE a.actor = w.owner ORDER BY a.timestamp_ms DESC LIMIT $4::int + 1) a
  ) r`;
assertChainReadThroughViews(TRADED_SQL);

const TRADE_KINDS = ["trade_buy", "trade_sell"];

type StampRow = Readonly<{ ready: boolean; as_of_checkpoint: string | null; as_of_ms: string | null; balance: string }>;

/** The sorted linked addresses' md5, the rule `social_trader_pnl.wallets_digest` uses (`walletsDigest` in `home/trader-pnl.ts`). */
export function walletsDigest(addresses: readonly string[]): string {
  return createHash("md5").update([...new Set(addresses)].sort().join(",")).digest("hex");
}

export type ThesisPosition = Readonly<{ ready: false }> | Readonly<{ ready: true; as_of_checkpoint: number; as_of_ms: number; balance: string }>;

/** What the wallets hold of the coin at their sync cut (`STAMP_SQL`), or not ready while any wallet syncs. */
export async function readThesisPosition(db: ReadableDatabase, wallets: readonly string[], coinType: string): Promise<ThesisPosition> {
  const row = (await db.read<StampRow>(STAMP_SQL, [wallets, coinType])).rows[0];
  if (!row?.ready || row.as_of_checkpoint === null || row.as_of_ms === null) return { ready: false };
  return { ready: true, as_of_checkpoint: Number(row.as_of_checkpoint), as_of_ms: Number(row.as_of_ms), balance: row.balance };
}

/** The stamp a thesis freezes: the position and the coin's figures. No coin of this release has a complete cost basis. */
export function thesisStamp(eligibility: CoinThesisStamp["eligibility"], position: Extract<ThesisPosition, { ready: true }>, coin: ListedCoin): CoinThesisStamp {
  return {
    eligibility,
    as_of_checkpoint: position.as_of_checkpoint,
    as_of_ms: position.as_of_ms,
    balance_atoms: position.balance,
    decimals: coin.decimals,
    supply_atoms: coin.supply_atoms,
    price_usd: coin.price_usd,
    basis_complete: false,
    avg_entry_usd: null,
    bought_usd: null,
    sold_usd: null,
    realized_usd: null,
  };
}

export type ThesisEligibility = Readonly<{ reason: CoinThesisReason; stamp: CoinThesisStamp | null; digest: string | null }>;

export type EligibilityInput = Readonly<{
  callsign: string | null;
  /** The account's linked wallets, read only once the callsign passes. */
  wallets: () => Promise<readonly string[]>;
  coin: ListedCoin;
  /** Activity kinds this request hides: while trades are hidden, past trades make no one eligible. */
  hiddenKinds: readonly string[];
  rowsPerWallet?: number;
}>;

/**
 * The one gate behind the eligibility read and the post, in order: no callsign, no linked wallet, a wallet
 * still syncing, a balance (`holds`), else a trade of the coin in each wallet's newest
 * `COST_BASIS_ROWS_PER_WALLET + 1` rows (`traded`; a full window with no trade is `unknown`).
 */
export async function checkEligibility(db: ReadableDatabase, input: EligibilityInput): Promise<ThesisEligibility> {
  const refused = (reason: CoinThesisReason): ThesisEligibility => ({ reason, stamp: null, digest: null });
  if (!input.callsign) return refused("no_callsign");
  const wallets = await input.wallets();
  if (wallets.length === 0) return refused("no_wallet");
  const position = await readThesisPosition(db, wallets, input.coin.coin_type);
  if (!position.ready) return refused("syncing");
  const eligible = (eligibility: CoinThesisStamp["eligibility"]): ThesisEligibility =>
    ({ reason: eligibility, stamp: thesisStamp(eligibility, position, input.coin), digest: walletsDigest(wallets) });
  if (BigInt(position.balance) > 0n) return eligible("holds");
  if (input.hiddenKinds.some((kind) => TRADE_KINDS.includes(kind))) return refused("not_found_trade");
  const rows = input.rowsPerWallet ?? COST_BASIS_ROWS_PER_WALLET;
  const probe = (await db.read<{ traded: boolean; capped: boolean }>(TRADED_SQL, [wallets, input.coin.coin_type, TRADE_KINDS, rows])).rows[0];
  if (probe?.traded) return eligible("traded");
  return refused(probe?.capped ? "unknown" : "not_found_trade");
}
