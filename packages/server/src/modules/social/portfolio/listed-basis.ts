import { recordMetric } from "@blast/core/lib/metrics.ts";
import { throughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import type { CostBasisRow } from "./cost-basis.ts";

/** Balance changes read per account. One with more shows no cost for its listed coins. */
const LISTED_CHANGES_LIMIT = 5_000;
/** Every payment moves them, and the portfolio shows them as cash, without a cost. */
const CASH = [PORTFOLIO_COIN_TYPES.sui, PORTFOLIO_COIN_TYPES.usdc];

type ChangeRow = { coin_type: string; balance: string; actor: string; checkpoint: string; tx_slot: string; timestamp_ms: string | null; change: string; usd: string | null };

/**
 * Each balance change of the listed coins the wallets hold, beside what they hold, in one snapshot and only while every
 * wallet is synced. $1 the wallets, $2 cash, $3 one coin or null, $4 the most rows. `usd` prices the wallet's own
 * change at its share of the swap, as the rest may be a router's fee or a gift to someone else: the view cannot tell.
 * The limit cuts before the sort, so a wallet with a huge history stops at $4 rows; a cut result is never used. The
 * coins go to the view as an array, so that it reads each wallet's history once and looks up swaps for these coins alone.
 */
const LISTED_CHANGES_SQL = throughViews(`SELECT * FROM (WITH held AS MATERIALIZED (
    SELECT b.coin_type, sum(b.balance) AS balance FROM chain_read_v1.wallet_balances b
    WHERE b.owner = ANY((SELECT $1::text[])::text[]) AND b.balance > 0 AND b.coin_type <> ALL($2::text[]) AND ($3::text IS NULL OR b.coin_type = $3)
      AND EXISTS (SELECT FROM chain_read_v1.listed_coins l WHERE l.coin_type = b.coin_type AND jsonb_array_length(l.pools) > 0)
      AND NOT EXISTS (SELECT FROM unnest((SELECT $1::text[])) AS w(owner) LEFT JOIN chain_read_v1.wallet_sync s USING (owner) WHERE s.status IS DISTINCT FROM 'ready')
    GROUP BY b.coin_type
  ), changes AS (
    SELECT c.* FROM chain_read_v1.wallet_coin_changes c
    WHERE c.owner = ANY((SELECT $1::text[])::text[]) AND c.coin_type = ANY(ARRAY(SELECT held.coin_type FROM held))
    LIMIT $4
  )
  SELECT coin_type, held.balance::text, c.owner AS actor, c.checkpoint::text, c.tx_slot::text, c.timestamp_ms::text, c.change::text,
    round(abs(c.change) * c.swap_usd / nullif(c.swap_coin_amount, 0), 18)::text AS usd
  FROM changes c JOIN held USING (coin_type)) listed ORDER BY checkpoint::bigint, tx_slot::bigint`);

/**
 * The trades of the listed coins (BLAST, MANIFEST) an account holds, as the cost basis reads them. The PnL receipts
 * cover launched coins only, so these come from the wallets' balance changes, and only for a coin whose changes add up
 * to its balance: a wallet that held some before it was linked has no known cost.
 *
 * A change no listed pool explains is a buy or a sale at an unknown price, never a gift: the indexer cannot tell a
 * transfer from a swap on a DEX it does not read.
 */
export async function readListedTrades(db: ReadableDatabase, addresses: readonly string[], coinType: string | null = null): Promise<readonly CostBasisRow[]> {
  if (addresses.length === 0) return [];
  try {
    const { rows } = await db.read<ChangeRow>(LISTED_CHANGES_SQL, [[...addresses], CASH, coinType, LISTED_CHANGES_LIMIT + 1]);
    if (rows.length > LISTED_CHANGES_LIMIT) {
      recordMetric("social.listed_basis", { outcome: "truncated" });
      return [];
    }
    return [...Map.groupBy(rows, row => row.coin_type).values()].flatMap(wholeHistory);
  } catch {
    recordMetric("social.listed_basis", { outcome: "unavailable" });
    return [];
  }
}

function wholeHistory(changes: readonly ChangeRow[]): CostBasisRow[] {
  const total = changes.reduce((sum, { change }) => sum + BigInt(change), 0n);
  if (total !== BigInt(changes[0]!.balance)) return [];
  // The account is one holding: what one of its wallets sent another in a transaction is no change.
  const transactions = Map.groupBy(changes, ({ checkpoint, tx_slot }) => `${checkpoint}:${tx_slot}`);
  return [...transactions.values()].flatMap((moves): CostBasisRow[] => {
    const [first] = moves;
    const atoms = moves.reduce((sum, { change }) => sum + BigInt(change), 0n);
    if (atoms === 0n) return [];
    return [{
      kind: atoms > 0n ? "trade_buy" : "trade_sell",
      ...(first!.timestamp_ms === null ? {} : { timestamp_ms: first!.timestamp_ms }),
      asset_id: first!.coin_type, presale_id: null, actor: first!.actor, quote_amount: "0", quote_refund: null,
      coin_amount: (atoms > 0n ? atoms : -atoms).toString(),
      usd_value: moves.length === 1 ? first!.usd : null,
    }];
  });
}
