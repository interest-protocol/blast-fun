import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { ACTIVITY_ID_PATTERN } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS, TEST_SUI_LAUNCH_TYPES } from "../read-model/blast-launch-coins.ts";
import { parseChartTradesQuery } from "./chart-trades.ts";

type Query = {
  mode: "tags" | "chart" | "wallet" | "profile";
  coin?: string;
  from?: number;
  to?: number;
  positions?: string[];
  wallet?: string;
  callsign?: string;
  before?: [string, string];
};
function invalid(): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "smart_money" } });
}

function parseBefore(params: URLSearchParams) {
  let before: Query["before"];
  const cursor = params.get("before");
  if (cursor !== null) {
    const [ms, id, ...extra] = cursor.split(",");
    if (extra.length || !ms || !/^\d{1,15}$/.test(ms) || !id || !ACTIVITY_ID_PATTERN.test(id)) invalid();
    before = [ms, id];
  }
  return before;
}

export function parseSmartMoney(params: URLSearchParams): Query {
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) invalid();
  const positions = params.get("positions");
  if (positions !== null) {
    const ids = positions.split(",");
    if (keys.length !== 1 || ids.length > 50 || !ids.every((id) => ACTIVITY_ID_PATTERN.test(id))) invalid();
    return { mode: "tags", positions: [...new Set(ids)].sort() };
  }
  const before = parseBefore(params);
  if (params.has("coin")) {
    if (keys.some((key) => !["coin", "from_ms", "to_ms", "before"].includes(key))) invalid();
    const { coinType, fromMs, toMs } = parseChartTradesQuery(params, true);
    return { mode: "chart", coin: coinType, from: fromMs, to: toMs, before };
  }
  if (keys.length !== (before ? 2 : 1)) invalid();
  const wallet = params.get("wallet");
  if (wallet && SUI_OBJECT_ID_PATTERN.test(wallet)) return { mode: "wallet", wallet, before };
  const callsign = params.get("callsign");
  if (callsign && isSocialCallsign(callsign)) return { mode: "profile", callsign, before };
  return invalid();
}

// Bound the indexed input, including when no wallet in a busy chart window qualifies.
// Continue from the last examined row, even on a page with no visible markers.
function candidateSql(mode: Query["mode"], cards: boolean, limit: number) {
  const filter =
    mode === "chart"
      ? "t.coin_type = $1 AND t.timestamp_ms > $2 AND t.timestamp_ms <= $3 AND EXISTS (SELECT 1 FROM assets WHERE coin_type=$1)"
      : mode === "tags"
        ? "t.activity_id = ANY($1::text[])"
        : "t.profit > 0 AND EXISTS (SELECT 1 FROM holdings h JOIN scores s USING(actor) WHERE h.actor=t.actor AND h.coin_type=t.coin_type AND h.complete)";
  const fields =
    mode === "tags"
      ? ""
      : "AND (t.timestamp_ms,t.chain_position) < " +
        (cards ? "($2::bigint,$3::bigint[])" : "($4::bigint,$5::bigint[])");
  return `candidates AS MATERIALIZED (
      SELECT t.* FROM social_smart_trades t WHERE ${filter} ${fields}
      ORDER BY t.timestamp_ms DESC,t.chain_position DESC LIMIT ${limit + 1}
    ),`;
}

function statement(mode: Query["mode"]) {
  const profile = mode === "profile";
  const cards = profile || mode === "wallet";
  const limit = cards ? 30 : 300;
  const source = profile
    ? "SELECT w.address AS actor FROM social_wallet_owners w JOIN social_account_callsigns c USING (account_id) WHERE c.callsign = $1"
    : "SELECT $1::text AS actor";
  const candidates = candidateSql(mode, cards, limit);
  return `SELECT * FROM (WITH
    cut AS MATERIALIZED (
      SELECT (value->>'asOfMs')::bigint AS ms, value->'after'->>0 AS checkpoint
      FROM social_smart_progress CROSS JOIN chain_read_v1.blast_pnl_period p CROSS JOIN chain_read_v1.watermark w
      WHERE value->>'ready' = 'true' AND value->>'first' = p.first_checkpoint::text
        AND value->>'deployment' = w.deployment_fingerprint
        AND w.market_checkpoint IS NOT NULL AND w.presale_checkpoint IS NOT NULL
        AND (value->'after'->>0)::bigint <= least(w.market_checkpoint,w.presale_checkpoint)
        AND (value->>'asOfMs')::bigint >= w.observed_ms - 120000
    ),
    ${cards ? "requested AS MATERIALIZED (" + source + ")," : ""}
    assets AS MATERIALIZED (
      SELECT c.coin_type,c.symbol,c.decimals,c.icon_url
      FROM ${BLAST_LAUNCH_COINS} c
      WHERE NOT EXISTS (SELECT 1 FROM ${TEST_SUI_LAUNCH_TYPES} test WHERE test.coin_type=c.coin_type)
        AND ((c.presale_id IS NOT NULL AND EXISTS (SELECT 1 FROM chain_read_v1.presales s
          WHERE s.presale_id=c.presale_id AND s.lifecycle='migrated'))
          OR (c.launch_id IS NOT NULL AND EXISTS (SELECT 1 FROM chain_read_v1.pools p
            WHERE p.pool_id=c.launch_id AND p.venue='blast_curve' AND p.lifecycle IN ('live','migration_ready','migrated'))
            AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales s WHERE s.sale_token=c.coin_type)))
    ),
    ${cards ? "" : candidates}
    actors AS MATERIALIZED (${cards ? "SELECT actor FROM requested" : "SELECT DISTINCT actor FROM candidates"}),
    pending AS MATERIALIZED (
      SELECT DISTINCT a.actor FROM chain_read_v1.activity a
      WHERE a.checkpoint > (SELECT checkpoint::bigint FROM cut)
    ),
    named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT actor FROM actors)")}),
    holdings AS MATERIALIZED (
      SELECT s.*, a.symbol,a.decimals,a.icon_url,
        s.reconciled AND s.tracked = s.expected AND s.tracked = coalesce(b.balance,0)
          AND NOT EXISTS (SELECT 1 FROM chain_read_v1.coin_unavailable u
            WHERE u.coin_type=s.coin_type AND u.scope='balances') AS complete
      FROM actors r JOIN social_smart_positions s USING (actor)
      JOIN assets a USING (coin_type)
      LEFT JOIN LATERAL (SELECT balance FROM chain_read_v1.coin_balances b
        WHERE b.owner=s.actor AND b.coin_type=s.coin_type LIMIT 1) b ON true
      WHERE NOT EXISTS (SELECT FROM pending WHERE pending.actor=s.actor)
    ),
    scores AS MATERIALIZED (
      SELECT h.actor, i.callsign, sum(h.buys) AS buys, sum(h.sells) AS sells, coalesce(sum(h.wins) FILTER (WHERE h.complete),0) AS wins,
        CASE WHEN bool_and(h.complete AND h.realised IS NOT NULL) THEN sum(h.realised) END AS net
      FROM holdings h LEFT JOIN named n ON n.address=h.actor
      LEFT JOIN social_accounts a ON a.account_id=n.account_id
      LEFT JOIN social_account_identities i ON i.account_id=n.account_id
      GROUP BY h.actor,i.callsign,n.named_from_ms,a.portfolio_public
      HAVING (a.portfolio_public AND n.named_from_ms <= min(h.first_ms))
        OR (NOT EXISTS (SELECT 1 FROM social_account_wallets w WHERE w.address=h.actor)
          AND NOT EXISTS (SELECT 1 FROM mission_control_account_wallets w WHERE w.sui_address=h.actor)
          AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address=h.actor))
    ),
    ${cards ? candidates : ""}
    page AS (SELECT * FROM candidates ORDER BY timestamp_ms DESC,chain_position DESC LIMIT ${limit})
    SELECT cut.ms AS "asOfMs", cut.checkpoint,
      ${
        cards
          ? `ARRAY(SELECT json_build_object('wallet',${profile ? "NULL" : "actor"},'callsign',callsign,
        'smart',coalesce(net>0,false),'realizedUsd',trim_scale(net * 1e-18)::text,
        'buys',buys,'sells',sells,'wins',wins) FROM scores ORDER BY actor)`
          : "ARRAY[]::json[]"
      } AS wallets,
      ARRAY(SELECT json_build_object(
        'position',t.activity_id,'wallet',${profile ? "NULL" : "t.actor"},'callsign',s.callsign,'timestampMs',t.timestamp_ms,
        'digest',t.digest,'side',t.side,'venue',t.venue,'coin',t.coin_type,'symbol',h.symbol,
        'decimals',h.decimals,'icon',h.icon_url,'amount',t.coin_amount::text,'quote',t.quote_type,
        'quoteAmount',t.quote_amount::text,'usd',t.usd_value::text,'smart',coalesce(s.net>0,false),
        'costUsd',CASE WHEN h.complete THEN trim_scale(t.cost * 1e-18)::text END,
        'profitUsd',CASE WHEN h.complete THEN trim_scale(t.profit * 1e-18)::text END,
        'returnPct',CASE WHEN h.complete THEN round(100*t.profit/nullif(t.cost,0),4)::text END)
        FROM page t JOIN holdings h USING(actor,coin_type) JOIN scores s USING(actor)
        WHERE ${cards ? "h.complete" : mode === "chart" ? "s.net > 0" : "true"}
        ORDER BY t.timestamp_ms DESC,t.chain_position DESC) AS trades,
      CASE WHEN (SELECT count(*) FROM candidates) > ${limit} THEN
        (SELECT timestamp_ms::text || ',' || activity_id FROM page ORDER BY timestamp_ms,chain_position LIMIT 1) END AS next
    FROM cut) AS smart_money`;
}

export async function readSmartMoney(db: ReadableDatabase, query: Query): Promise<SmartMoneyPage> {
  const args =
    query.mode === "tags"
      ? [query.positions]
      : [
          query.wallet ?? query.callsign ?? query.coin,
          ...(query.mode === "chart" ? [query.from, query.to] : []),
          query.before?.[0] ?? "9223372036854775807",
          query.before?.[1].split(":") ?? [],
        ];
  const { rows } = await db.read<Omit<SmartMoneyPage, "asOfMs"> & { asOfMs: string }>(statement(query.mode), args);
  if (!rows[0]) throw new SocialRouteError("service_unavailable");
  if (query.positions?.some((id) => BigInt(id.split(":")[0]) > BigInt(rows[0].checkpoint))) {
    throw new SocialRouteError("service_unavailable");
  }
  return { ...rows[0], asOfMs: Number(rows[0].asOfMs) };
}
