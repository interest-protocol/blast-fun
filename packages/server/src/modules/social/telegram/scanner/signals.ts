import { canonicalQuoteSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { LRUCache } from "lru-cache";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { shareBps } from "../../home/aggregate.ts";
import { LAUNCH_ROLES } from "../../home/launch-roles.ts";
import type { Signals } from "./card.ts";
import type { ScannerMarket } from "./market.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

// The Dev is the wallet that owns the fee cap now (launch_roles), as on Home
// and the coin page: never the worker that published the coin.
// A graduated coin's current pool may be Cetus. Match Launch New against
// the original curve ID, including on every earlier launch by this wallet.
const sql = `SELECT * FROM (WITH quantum AS (
 SELECT DISTINCT pq.coin_type FROM social_post_quantum_launches pq
 WHERE pq.coin_type=$1 AND pq.published_launch_id=$4
), identity AS MATERIALIZED (
 SELECT coalesce(c.supply,c.total_supply,ps.total_supply)::text AS supply,
        CASE WHEN q.coin_type IS NOT NULL THEN true
             WHEN sale.creator IS NOT NULL OR l.published_launch_id IS NOT NULL THEN false END AS quantum,
        coalesce(sale.creator,r.dev) AS dev,
        CASE WHEN sale.creator IS NULL AND r.launcher IS DISTINCT FROM r.dev THEN r.launcher END AS former
 FROM (SELECT $1::text AS coin_type) s
 LEFT JOIN chain_read_v1.coins c USING (coin_type)
 LEFT JOIN ${LAUNCH_ROLES} r ON r.coin_type=s.coin_type
 LEFT JOIN chain_read_v1.presales sale ON sale.presale_id=$2 AND sale.sale_token=s.coin_type
 LEFT JOIN chain_read_v1.presale_coin_supply ps ON sale.presale_id IS NOT NULL AND ps.coin_type=s.coin_type
 LEFT JOIN social_launch_draft_links l ON l.published_launch_id=$4
 LEFT JOIN quantum q ON q.coin_type=s.coin_type
), history AS (
 SELECT p.coin_type,p.lifecycle='migrated' AS graduated
 FROM identity i JOIN chain_read_v1.coins c ON c.launcher=i.dev
 JOIN chain_read_v1.pools p ON p.coin_type=c.coin_type AND p.venue='blast_curve'
 WHERE p.coin_type<>$1 AND p.created_at_ms<$5::bigint
   AND ${canonicalQuoteSql("p.quote_type")} <> ALL($6::text[])
   AND NOT EXISTS (SELECT FROM social_post_quantum_launches q WHERE q.coin_type=c.coin_type)
)
SELECT quantum,dev,supply,
  (SELECT count(published_launch_id)::int FROM social_post_quantum_launches) AS publications,
  CASE WHEN dev IS NOT NULL AND $5::bigint IS NOT NULL THEN (SELECT count(*)::int FROM history) END AS previous,
  CASE WHEN dev IS NOT NULL AND $5::bigint IS NOT NULL THEN (SELECT count(*)::int FROM history WHERE graduated) END AS graduated,
  CASE WHEN dev IS NOT NULL THEN EXISTS (
    SELECT FROM chain_read_v1.activity WHERE actor=dev AND coin_type=$1
      AND kind='trade_buy' AND checkpoint <= $3::bigint
  ) END AS bought,
  CASE WHEN dev IS NOT NULL THEN EXISTS (
    SELECT FROM chain_read_v1.activity a WHERE a.actor=dev AND a.coin_type=$1
      AND a.kind='trade_sell' AND a.checkpoint <= $3::bigint AND NOT ${UNSOLD_LEFTOVER}
  ) END AS sold,
  EXISTS (SELECT FROM chain_read_v1.activity a WHERE a.actor=former AND a.coin_type=$1
      AND a.kind='trade_sell' AND a.checkpoint <= $3::bigint AND NOT ${UNSOLD_LEFTOVER}) AS "launcherSold",
  EXISTS (SELECT FROM chain_read_v1.activity WHERE actor=dev AND coin_type=$1
      AND kind='trade_unresolved' AND checkpoint <= $3::bigint) AS unresolved,
  CASE WHEN dev IS NOT NULL THEN (
    SELECT coalesce(sum(balance),0)::text FROM chain_read_v1.coin_balances
      WHERE owner=dev AND coin_type=$1
  ) END AS balance
FROM identity) AS signals`;

// Published PQ launches are indexed by digest, not by launch signer. Share
// the receipt lookup across chats and coins. Keep current attribution live.
type Prior = {
  signer: string | null;
  coin_type: string;
  created: string;
  graduated: boolean;
};
type PriorIndex = {
  publications: number;
  bySigner: Map<string | null, Prior[]>;
};
const priorQuantum = new LRUCache<ReadableDatabase, PriorIndex, number>({
  max: 1,
  ttl: 30_000,
  fetchMethod: async (db, _, { context: publications }) => {
    const rows = (
      await db.read<Prior>(
        `SELECT CASE WHEN count(*)=1 THEN max(tx.sender) END AS signer,
      q.coin_type,p.created_at_ms::text AS created,p.lifecycle='migrated' AS graduated
     FROM social_post_quantum_launches q
     JOIN chain_read_v1.pools p ON p.pool_key='blast_curve:' || q.published_launch_id
       AND p.coin_type=q.coin_type AND p.venue='blast_curve'
     LEFT JOIN chain_read_v1.transaction_evidence tx ON tx.digest=q.launch_digest AND tx.success
     WHERE ${canonicalQuoteSql("p.quote_type")} <> ALL($1::text[])
     GROUP BY q.coin_type,p.created_at_ms,p.lifecycle`,
        [TEST_SUI_COIN_TYPES],
      )
    ).rows;
    return { publications, bySigner: Map.groupBy(rows, (p) => p.signer) };
  },
});

// Published launches are append-only. A new publication invalidates a warm
// index immediately, even when two coins launch within one cache interval.
async function previousFor(db: ReadableDatabase, publications: number) {
  const cached = priorQuantum.get(db);
  if (cached?.publications === publications) return cached.bySigner;
  const index = await priorQuantum.fetch(db, {
    context: publications,
    forceRefresh: true,
  });
  return index?.publications === publications ? index.bySigner : undefined;
}

type SignalsCoin = Pick<
  ScannerMarket,
  "type" | "launchId" | "launched" | "marketCheckpoint" | "holders"
> & { market: Pick<ScannerMarket["market"], "presale_id"> };

export async function scannerSignals(
  db: ReadableDatabase,
  coin: SignalsCoin,
): Promise<Signals | undefined> {
  const { market } = coin;
  const [row] = (
    await db.read<
      Omit<Signals, "holding"> & {
        dev: string | null;
        publications: number;
        supply: string | null;
        balance: string | null;
        unresolved: boolean;
      }
    >(sql, [
      coin.type,
      market.presale_id,
      coin.marketCheckpoint,
      coin.launchId,
      coin.launched,
      TEST_SUI_COIN_TYPES,
    ])
  ).rows;
  if (!row) return;
  const { quantum, bought, sold, launcherSold, balance } = row;
  const bps =
    balance === null || coin.holders === null
      ? null
      : shareBps(balance, row.supply);
  const holding =
    bps === null
      ? null
      : bps === 0 && balance !== "0"
        ? "&lt;0.01%"
        : bps / 100 + "%";
  let { previous, graduated } = row;
  if (row.dev && coin.launched && previous != null && graduated != null) {
    const history = await previousFor(db, row.publications).catch(
      () => undefined,
    );
    const earlier = (p: Prior) =>
      p.coin_type !== coin.type && Number(p.created) < Number(coin.launched);
    if (!history || history.get(null)?.some(earlier)) {
      previous = graduated = null;
    } else {
      const byDev = history.get(row.dev)?.filter(earlier) ?? [];
      previous += byDev.length;
      graduated += byDev.filter((p) => p.graduated).length;
    }
  }
  return {
    quantum,
    previous,
    graduated,
    bought: row.unresolved && !bought ? null : bought,
    sold: row.unresolved && !sold ? null : sold,
    launcherSold,
    holding,
  };
}
