import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { z } from "zod";

import { assertChainReadThroughViews, throughViews } from "@blast/core/modules/database/modules.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  HOME_BIG_TRADE_USD,
  HOME_CHART_TRADES_MAX,
  HOME_CHART_TRADES_SPAN_MS,
  HOME_CREATOR_TRADES_PARAM,
  type HomeChartTrade,
  type HomeChartTradesPage,
} from "@blast/core/modules/social/contracts/coin-market.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { socialParameter } from "@blast/server/modules/social/route-kit/validation.ts";

import { actorOf } from "@blast/server/modules/social/home/aggregate.ts";
import { readPeople } from "@blast/server/modules/social/home/coins.ts";
import { LAUNCH_ROLES } from "@blast/server/modules/social/home/launch-roles.ts";
import { parseMarketCoin } from "@blast/server/modules/social/home/market.ts";
import { HOME_MARKET_COIN_SOURCES, homeListCoinSources } from "@blast/server/modules/social/home/sources.ts";
import { readHomeBounds, visibleKinds } from "@blast/server/modules/social/home/sql.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

/**
 * Redesign gap 7: the chart's trade overlays (`HomeChartTradesPage`,
 * `contracts/coin-market.ts`). "Big trades" are the coin's trades of at
 * least `min_usd` in the chart's span; "My swaps" are the viewer's own trades
 * of the coin from every wallet linked to the account; "Dev trades"
 * (`creator=1`) are the trades of the coin's dev now (a sale's creator), at any size
 * a trades list shows (`TINY_TRADE_USD` still applies). Each is one range of
 * blast-infra's `activity` indexes, bounded by the span (at most
 * `HOME_CHART_TRADES_SPAN_MS`), the market pipeline's checkpoint and the
 * chain clock, newest first, at most `HOME_CHART_TRADES_MAX`: past it the
 * newest are kept and the page says `truncated`. Each actor is
 * named by the naming rule at its trade's time (`read-model/naming.ts`).
 */

const TRADE_KINDS = ["trade_buy", "trade_sell"] as const;
const MS = z.string().regex(/^(0|[1-9][0-9]{0,15})$/).transform(Number);

export type ChartTradesQuery = Readonly<{ coinType: string; fromMs: number; toMs: number; minUsd: number; signals?: true; creator?: true }>;

function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  if (values.length > 1) throw new SocialRouteError("invalid_parameter", { extra: { parameter: name } });
  return values[0] ?? null;
}

/**
 * `coin`, `from_ms` and `to_ms` (the span, at most 30 days, `from_ms < to_ms`), and for big trades
 * `min_usd` (at least `HOME_BIG_TRADE_USD`). One wallet's trades, the dev's (`creator=1`) or the viewer's own
 * (`mine`), keep every trade and refuse it; the viewer's own also refuse `creator`.
 */
export function parseChartTradesQuery(params: URLSearchParams, mine = false): ChartTradesQuery {
  const coinType = parseMarketCoin(params);
  const fromMs = socialParameter(MS, single(params, "from_ms"), "from_ms");
  const toMs = socialParameter(MS, single(params, "to_ms"), "to_ms");
  if (toMs <= fromMs || toMs - fromMs > HOME_CHART_TRADES_SPAN_MS) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "from_ms" } });
  const rawCreator = single(params, HOME_CREATOR_TRADES_PARAM);
  if (rawCreator !== null && (mine || rawCreator !== "1")) throw new SocialRouteError("invalid_parameter", { extra: { parameter: HOME_CREATOR_TRADES_PARAM } });
  const creator = rawCreator !== null;
  const signals = single(params, "signals");
  if (signals !== null && (!creator || signals !== "1"))
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "signals" } });
  const rawMin = single(params, "min_usd");
  if ((mine || creator) && rawMin !== null) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "min_usd" } });
  const minUsd = rawMin === null ? HOME_BIG_TRADE_USD
    : socialParameter(z.string().regex(/^[1-9][0-9]{0,8}$/).transform(Number).pipe(z.number().min(HOME_BIG_TRADE_USD)), rawMin, "min_usd");
  return { coinType, fromMs, toMs, minUsd, ...(signals ? { signals: true as const } : {}), ...(creator ? { creator: true } : {}) };
}

/**
 * $1 coin type, $2 from (exclusive), $3 to (inclusive), $4 the market
 * checkpoint, $5 the visible trade kinds, $6 the filter's value (the
 * smallest USD, or the wallets), $7 rows to read. One statement per filter,
 * so each can plan for its own index: the coin's time range for big trades,
 * each wallet's for the dev's and the viewer's own.
 */
function chartTradesSql(filter: string): string {
  return `SELECT t.* FROM (
  WITH chart_trades AS MATERIALIZED (
    SELECT a.checkpoint, a.tx_slot, a.event_slot, a.part, a.digest, a.timestamp_ms, a.kind, a.actor,
      a.coin_amount, a.quote_amount, a.usd_value
    FROM chain_read_v1.activity a
    WHERE a.coin_type = $1 AND a.timestamp_ms > $2::bigint AND a.timestamp_ms <= $3::bigint
      AND a.kind = ANY($5::text[]) AND a.checkpoint <= $4::bigint AND NOT ${tinyTradeSql("a")}
      AND ${filter} AND NOT ${UNSOLD_LEFTOVER}
    ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC
    LIMIT $7::int
  ), chart_named AS MATERIALIZED (
    ${namedWalletsOfSql("ARRAY(SELECT DISTINCT c.actor FROM chart_trades c)")}
  )
  SELECT c.checkpoint::text AS checkpoint, c.tx_slot::text AS tx_slot, c.event_slot::text AS event_slot, c.part::text AS part,
    c.digest, c.timestamp_ms::text AS timestamp_ms, c.kind, c.actor, c.coin_amount::text AS coin_amount,
    c.quote_amount::text AS quote_amount, round(c.usd_value, 2)::text AS usd,
    (SELECT n.account_id::text FROM chart_named n WHERE n.address = c.actor AND n.named_from_ms <= c.timestamp_ms LIMIT 1) AS account_id
  FROM chart_trades c
) t
ORDER BY t.timestamp_ms::bigint DESC, t.checkpoint::bigint DESC, t.tx_slot::bigint DESC, t.event_slot::bigint DESC, t.part::bigint DESC`;
}

export const BIG_TRADES_SQL = chartTradesSql("a.usd_value >= $6::numeric");
export const MY_TRADES_SQL = chartTradesSql("a.actor = ANY($6::text[])");
assertChainReadThroughViews(BIG_TRADES_SQL);
assertChainReadThroughViews(MY_TRADES_SQL);

const KNOWN_COIN_SQL = `SELECT 1 FROM ${HOME_MARKET_COIN_SOURCES} c WHERE c.sale_token = $1 LIMIT 1`;
assertChainReadThroughViews(KNOWN_COIN_SQL);

/**
 * $1 coin type: the wallet whose trades are marked as the dev's. A sale's is its creator, as the sale's page names it;
 * any other Blast coin's is its dev now, the wallet Home's Dev figures count (`trader-stats.ts`). Null for a coin
 * nobody launched here. Only that wallet is read, never others its owner linked.
 * A curve still filling is known here too (`homeListCoinSources`), looked up by id as the holders read does.
 */
export const coinCreatorSql = fromCatalog(() => throughViews(`SELECT CASE WHEN c.tracked_pool_only THEN NULL WHEN c.presale_id IS NULL THEN r.dev ELSE p.creator END AS creator
  FROM ${homeListCoinSources()} c
  LEFT JOIN ${SHOWN_PRESALES} p ON p.presale_id = c.presale_id
  LEFT JOIN ${LAUNCH_ROLES} r ON r.coin_type = c.sale_token
  WHERE c.source_id = coalesce((SELECT s.presale_id FROM ${SHOWN_PRESALES} s WHERE s.sale_token = $1 LIMIT 1), $1)
    AND c.sale_token = $1
  LIMIT 1`));

// Funding a vesting moves coins too. Exclude its entire digest, ambiguous
// custody and trades before classifying a direct outgoing transfer.
export const DEV_SIGNALS_SQL = `SELECT kind,ts::float8 AS timestamp_ms,digest,schedule_id FROM (
    WITH coverage AS (
      SELECT least(checkpoint,$5::bigint) cp,first_checkpoint FROM chain_read_v1.projection_coverage
      WHERE network='mainnet' AND pipeline='vesting' AND fault_checkpoint IS NULL AND checkpoint IS NOT NULL AND first_checkpoint IS NOT NULL
    )
    (SELECT 'vest' AS kind,s.created_timestamp_ms AS ts,s.created_digest AS digest,s.schedule_id
     FROM chain_read_v1.utility_vesting_schedules s CROSS JOIN coverage c
     WHERE s.coin_type=$1 AND s.creator=$2 AND s.created_checkpoint BETWEEN c.first_checkpoint AND c.cp
       AND s.created_timestamp_ms>$3 AND s.created_timestamp_ms<=$4
     ORDER BY s.created_timestamp_ms DESC,s.schedule_id LIMIT 100)
    UNION ALL
    (SELECT 'transfer',m.timestamp_ms,m.digest,NULL::text
     FROM chain_read_v1.blast_pnl_receipt_movements m CROSS JOIN coverage c
     JOIN chain_read_v1.blast_pnl_receipt_coverage r ON r.coin_type=$1
     WHERE m.owner=$2 AND m.coin_type=$1 AND m.sent>0 AND m.received=0
       AND m.counterparty IS NOT NULL AND m.counterparty<>m.owner AND NOT m.custody_ambiguous
       AND r.through_checkpoint IS NOT NULL AND r.first_checkpoint IS NOT NULL
       AND m.checkpoint BETWEEN greatest(r.first_checkpoint,c.first_checkpoint) AND least(r.through_checkpoint,c.cp)
       AND m.timestamp_ms>$3 AND m.timestamp_ms<=$4
       AND NOT EXISTS (SELECT 1 FROM chain_read_v1.utility_vesting_schedules s
         WHERE s.coin_type=$1 AND s.created_checkpoint=m.checkpoint AND s.created_digest=m.digest)
       AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.coin_type=$1
         AND a.checkpoint=m.checkpoint AND a.digest=m.digest AND a.kind IN ('trade_buy','trade_sell'))
     GROUP BY m.timestamp_ms,m.digest ORDER BY m.timestamp_ms DESC,m.digest LIMIT 100)
  ) AS signals
  ORDER BY ts DESC,digest,schedule_id`;
assertChainReadThroughViews(DEV_SIGNALS_SQL);

type ChartRow = Readonly<{
  checkpoint: string;
  tx_slot: string;
  event_slot: string;
  part: string;
  digest: string;
  timestamp_ms: string;
  kind: string;
  actor: string;
  coin_amount: string | null;
  quote_amount: string | null;
  usd: string | null;
  account_id: string | null;
}>;

export type ChartTradesContext = Readonly<{ nowMs: number; hiddenKinds: readonly string[] }>;

/**
 * The span's trades of the coin: every trade of `viewerWallets` (the viewer's
 * own) or of the coin's dev (`query.creator`), else the big trades (at
 * least `minUsd`). `not_found` when no shown sale, launch vault or public
 * curve trades the coin. The dev lookup also knows tracked pools, which have no dev.
 */
export async function readChartTrades(
  db: ReadableDatabase,
  query: ChartTradesQuery,
  viewerWallets: readonly string[] | null,
  context: ChartTradesContext,
): Promise<HomeChartTradesPage> {
  const [bounds, asOf, known] = await Promise.all([readHomeBounds(db, context.nowMs), readAsOf(db), db.read<{ creator?: string | null }>(query.creator ? coinCreatorSql() : KNOWN_COIN_SQL, [query.coinType])]);
  if (!asOf) throw new SocialRouteError("service_unavailable");
  if (known.rows.length === 0) throw new SocialRouteError("not_found");
  const toMs = Math.min(query.toMs, bounds.clockMs);
  const kinds = visibleKinds(context.hiddenKinds).filter((kind) => (TRADE_KINDS as readonly string[]).includes(kind));
  const creator = known.rows[0]!.creator ?? null;
  const creatorWallets = creator === null ? [] : [creator];
  const wallets = query.creator ? creatorWallets : viewerWallets;
  const empty = (truncated = false): HomeChartTradesPage => ({ coin_type: query.coinType, from_ms: query.fromMs, to_ms: toMs, min_usd: wallets === null ? query.minUsd : null, trades: [], truncated, as_of: asOf });
  if (toMs <= query.fromMs || kinds.length === 0 || wallets?.length === 0) return empty();
  const { rows } = await db.read<ChartRow>(wallets === null ? BIG_TRADES_SQL : MY_TRADES_SQL, [
    query.coinType, query.fromMs, toMs, bounds.marketCheckpoint, kinds,
    wallets === null ? String(query.minUsd) : [...new Set(wallets)], HOME_CHART_TRADES_MAX + 1,
  ]);
  const kept = rows.slice(0, HOME_CHART_TRADES_MAX);
  const people = await readPeople(db, kept.flatMap((row) => (row.account_id === null ? [] : [row.account_id])));
  const trades = kept.map((row): HomeChartTrade => ({
    entry_id: `a:${row.checkpoint}:${row.tx_slot}:${row.event_slot}:${row.part}`,
    digest: row.digest,
    timestamp_ms: Number(row.timestamp_ms),
    side: row.kind === "trade_buy" ? "buy" : "sell",
    coin_atoms: row.coin_amount ?? "0",
    quote_atoms: row.quote_amount ?? "0",
    usd: row.usd,
    actor: actorOf({ account_id: row.account_id, wallet: row.actor }, people.identities),
  }));
  const page = { ...empty(rows.length > HOME_CHART_TRADES_MAX), trades };
  if (!query.creator || !query.signals || !creator) return page;
  const signals = await db.read<NonNullable<HomeChartTradesPage["signals"]>[number]>(
    DEV_SIGNALS_SQL, [query.coinType, creator, query.fromMs, toMs, bounds.marketCheckpoint]);
  return { ...page, signals: signals.rows };
}
