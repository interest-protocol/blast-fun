import { throughViews } from "@blast/core/modules/database/modules.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { sellReturnSchema, type SellReturn, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { optionalSource } from "../optional-source.ts";
import { homeListCoinSources } from "./sources.ts";

/**
 * The indexer emits only Blast curve sells with a fully accounted cost. Match the exact
 * event, wallet and time even on the batch route, where the caller supplies all three.
 * A public wallet with no account can show its own result. A linked wallet needs both
 * public naming at the fill and permission to show its portfolio, including on an
 * otherwise anonymous trade. Do not combine a seller's other wallets into this result.
 * The owner view intentionally omits conflicting owners. A wallet counts as unlinked only
 * if none of its three underlying wallet sources claims it, including unresolved claims.
 * Keep the Home source lookup lateral and limited so it probes one coin per match.
 */
const sellReturnsSql = fromCatalog(() => throughViews(`SELECT * FROM (WITH requested AS MATERIALIZED (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
      position text, checkpoint bigint, tx_slot bigint, event_slot bigint, part bigint,
      actor text, timestamp_ms bigint)
  ), named AS MATERIALIZED (
    ${namedWalletsOfSql("ARRAY(SELECT r.actor FROM requested r)")}
  )
  SELECT r.position, s.cost_atoms::text AS cost, s.proceeds_atoms::text AS proceeds
  FROM requested r
  JOIN chain_read_v1.curve_sell_returns s USING (checkpoint, tx_slot, event_slot, part, actor, timestamp_ms)
  JOIN LATERAL (SELECT 1 FROM ${homeListCoinSources()} c WHERE c.source_id = s.coin_type LIMIT 1) shown ON true
  WHERE ((NOT EXISTS (SELECT 1 FROM social_account_wallets w WHERE w.address = r.actor)
      AND NOT EXISTS (SELECT 1 FROM mission_control_account_wallets w WHERE w.sui_address = r.actor)
      AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = r.actor))
      OR EXISTS (SELECT 1 FROM named n JOIN social_accounts a USING (account_id)
        WHERE n.address = r.actor AND n.named_from_ms <= r.timestamp_ms AND a.portfolio_public))) AS visible_returns`));

type ReturnRow = { position: string; cost: string; proceeds: string };

export async function readSellReturns(db: ReadableDatabase, traders: readonly TraderProfileRequest[]): Promise<Record<string, SellReturn>> {
  const requested = traders.flatMap(({ address, timestampMs, position }) => {
    if (!position) return [];
    const [checkpoint, tx_slot, event_slot, part] = position.split(":");
    return [{ position, checkpoint, tx_slot, event_slot, part, actor: address, timestamp_ms: timestampMs }];
  });
  if (!requested.length) return {};
  // Keep the trade and its name visible during a rolling indexer upgrade.
  return optionalSource("curve_sell_returns", async () => {
    const { rows } = await db.read<ReturnRow>(sellReturnsSql(), [JSON.stringify(requested)]);
    const returns: Record<string, SellReturn> = {};
    for (const row of rows) {
      const result = sellReturnSchema.safeParse({ costAtoms: row.cost, proceedsAtoms: row.proceeds });
      if (result.success) returns[row.position] = result.data;
    }
    return returns;
  }, {});
}
