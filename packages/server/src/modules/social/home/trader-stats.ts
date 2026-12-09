import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { HomeTraderStats } from "@blast/core/modules/social/contracts/home-schemas.ts";

import { shareBps } from "./aggregate.ts";
import type { SideRow } from "./sql.ts";

/** A holder balance from `chain_read_v1.coin_balances`, where the view's own rows are not a position ($2: the addresses left out). */
export const HOLDER_BALANCE_SQL = `cb.balance > 0 AND NOT (cb.owner = ANY($2::text[]))
        AND cb.owner <> ('0x' || repeat('0', 64))
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.pools pl WHERE pl.pool_key = cb.owner)`;

/** The coin facts the holder health needs: what it is, and the addresses that hold its supply rather than a position. */
export type TraderStatsCoin = Readonly<{ coin_type: string; presale_id: string | null; pool_id: string | null; launch_id: string | null }>;

export type HolderHealthRow = Readonly<{
  coin_type: string;
  /** The ten largest wallets' balances summed, atoms: 0 for a Blast coin no wallet holds, null for another coin without a holder row. */
  top10: string | null;
  /** The coin's launcher (`chain_read_v1.coins.launcher`); null for a coin not launched on Blast. */
  launcher: string | null;
  dev_balance: string | null;
  dev_sold: boolean;
}>;

/**
 * The holder half of the live `coin_stats.health` frame, as of the read, for the page's coins
 * (blast-infra `holder_health.rs` and `committed_reads/holders.rs`):
 *
 * - **Top 10**: the ten largest balances in `chain_read_v1.coin_balances`, one wallet each, as the
 *   indexer's holders read sums them. `0x0`, the sale's own object and any pool address are left
 *   out, as Home's holder list leaves them (they hold the supply, not a position).
 * - **Dev**: the coin's launcher (not its metadata creator) and that wallet's balance; a coin with
 *   no launcher (a sale's, an ecosystem coin) has no dev.
 * - **Dev sold**: the launcher ever signed a sell of the coin, on the curve or a venue
 *   (`chain_read_v1.activity`, by its `(actor, timestamp_ms)` index, so only the launcher's rows are read).
 *
 * $1 coin types, $2 the addresses left out, $3 the market checkpoint. Each step reads by index, bounded per coin.
 */
const HOLDER_HEALTH_SQL = `SELECT health.* FROM (
  SELECT c.coin_type, CASE WHEN k.coin_type IS NULL THEN top.balance ELSE coalesce(top.balance, 0) END::text AS top10, k.launcher, dev.balance::text AS dev_balance,
    k.launcher IS NOT NULL AND EXISTS (
      SELECT 1 FROM chain_read_v1.activity a
      WHERE a.actor = k.launcher AND a.coin_type = c.coin_type AND a.kind = 'trade_sell' AND a.checkpoint <= $3::bigint
    ) AS dev_sold
  FROM (SELECT DISTINCT unnest($1::text[]) AS coin_type) c
  LEFT JOIN chain_read_v1.coins k ON k.coin_type = c.coin_type
  CROSS JOIN LATERAL (
    SELECT sum(t.balance) AS balance FROM (
      SELECT cb.balance FROM chain_read_v1.coin_balances cb
      WHERE cb.coin_type = c.coin_type AND ${HOLDER_BALANCE_SQL}
      ORDER BY cb.balance DESC, cb.owner
      LIMIT 10) t
  ) top
  LEFT JOIN LATERAL (
    SELECT sum(cb.balance) AS balance FROM chain_read_v1.coin_balances cb
    WHERE cb.coin_type = c.coin_type AND cb.owner = k.launcher
  ) dev ON k.launcher IS NOT NULL
) AS health`;
assertChainReadThroughViews(HOLDER_HEALTH_SQL);

/** Each coin's holder health row, keyed by coin type; one statement for the page. */
export async function readHolderHealth(db: ReadableDatabase, coins: readonly TraderStatsCoin[], marketCheckpoint: number): Promise<ReadonlyMap<string, HolderHealthRow>> {
  if (coins.length === 0) return new Map();
  const excluded = [...new Set(coins.flatMap((coin) => [coin.presale_id, coin.pool_id, coin.launch_id].filter((id): id is string => typeof id === "string")))];
  const { rows } = await db.read<HolderHealthRow>(HOLDER_HEALTH_SQL, [coins.map((coin) => coin.coin_type), excluded, marketCheckpoint]);
  return new Map(rows.map((row) => [row.coin_type, row]));
}

/** Dollars to the cent as text, never "-0.00". */
export function centsText(usd: number): string {
  return (Math.round(usd * 100) / 100 || 0).toFixed(2);
}

/**
 * A filling curve's net flow in the window from its activity sides: dollars bought less dollars
 * sold. Null when a trade on either side is unpriced, since the net would then be a guess.
 */
export function sidesNetUsd(sides: readonly Pick<SideRow, "kind" | "usd" | "unpriced">[]): string | null {
  let net = 0;
  for (const row of sides) {
    const sign = row.kind === "trade_buy" ? 1 : row.kind === "trade_sell" ? -1 : 0;
    if (sign === 0) continue;
    if (Number(row.unpriced) > 0 || row.usd === null) return null;
    net += sign * Number(row.usd);
  }
  return centsText(net);
}

/** The row's `trader_stats`: the holder health over the coin's live supply, and the window's net with the time it was counted to. */
export function traderStatsOf(health: HolderHealthRow | undefined, supply: string | null, netUsd: string | null, netAsOfMs: number): HomeTraderStats {
  const top10 = health?.top10 ?? null;
  return {
    top10_bps: top10 === null ? null : shareBps(top10, supply),
    dev: health?.launcher ? { bps: shareBps(health.dev_balance ?? "0", supply), sold: health.dev_sold } : null,
    net_usd: netUsd,
    net_as_of_ms: netUsd === null ? null : netAsOfMs,
  };
}
