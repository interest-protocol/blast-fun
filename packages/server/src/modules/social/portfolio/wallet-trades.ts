import { createHash } from "node:crypto";
import { parseMarketCoin } from "../home/market.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { SOCIAL_WALLET_TRADES_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { parQuoteTypes } from "@blast/core/modules/social/contracts/create.ts";
import { WALLET_TRADE_LIMIT, walletTradesSchema, type WalletTrades } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import { liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { decodeActivityCursor } from "../activity/read.ts";
import { createReadCache, SHARED_READ_TTL_MS } from "../read-cache.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import { TRADE_EVIDENCE_JOIN, TRADE_USD, WALLET_ACTIVITY } from "./trade-evidence.ts";

type Cut = { market: string; receipts: string };
type Row = WalletTrades["trades"][number] & { cursor: string; summary?: WalletTrades["summary"]; ordinal?: string };

// Use exactly the fills displayed below, including receipt corrections. Never sum
// different quote assets together or make a partial valuation look complete.
const summarySql = `SELECT json_agg(t ORDER BY t.kind) FROM (
  SELECT kind, count(*)::int AS count, bool_or(settlement = 'gross') AS gross,
    CASE WHEN count(coin_atoms) = count(*) THEN sum(coin_atoms::numeric)::text END AS coin_atoms,
    CASE WHEN count(decimals) = count(*) AND min(decimals) = max(decimals) THEN min(decimals) END AS decimals,
    CASE WHEN count(dollars) = count(*) THEN trim_scale(sum(dollars))::text END AS usd_value,
    CASE WHEN min(quote_type) = max(quote_type) THEN min(quote_type) END AS quote_type,
    CASE WHEN min(quote_type) = max(quote_type) THEN min(quote_symbol) END AS quote_symbol,
    CASE WHEN min(quote_type) = max(quote_type) AND count(quote_decimals) = count(*) AND min(quote_decimals) = max(quote_decimals)
      THEN min(quote_decimals) END AS quote_decimals,
    CASE WHEN min(quote_type) = max(quote_type) AND count(quote_atoms) = count(*) THEN sum(quote_atoms::numeric)::text END AS quote_atoms
  FROM (
    SELECT *, CASE WHEN usd_value::numeric > 0 THEN usd_value::numeric
      WHEN quote_type = ANY($6::text[]) AND quote_atoms::numeric > 0 AND quote_decimals IS NOT NULL
      THEN (quote_atoms || 'e-' || quote_decimals)::numeric END AS dollars
    FROM fills
  ) priced GROUP BY kind
) t`;

function invalid(parameter: string): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter } });
}

function parsePage(address: string, params: URLSearchParams, scopeKey = address) {
  if (params.size === 0) return null;
  const cut = params.get("through");
  if (cut !== null && !/^[1-9]\d{0,18}$/.test(cut)) invalid("through");
  if (params.size === 1 && cut) {
    return { market: cut, receipts: cut, cursor: null, pinned: true };
  }
  const raw = params.get("before");
  if (params.size !== (cut ? 2 : 1) || !raw || raw.length > 200) invalid("before");
  const [scope, market, receipts, token, ...extra] = raw.split(".");
  if (scope !== scopeKey || !market || !receipts || !token || extra.length) invalid("before");
  if (![market, receipts].every((v) => /^(0|[1-9][0-9]{0,18})$/.test(v))) invalid("before");
  if (cut && (market !== cut || receipts !== cut)) invalid("through");
  const cursor = decodeActivityCursor(token);
  if (BigInt(cursor.checkpoint) > BigInt(market) || BigInt(cursor.checkpoint) > BigInt(receipts) ||
    [cursor.txSlot, cursor.eventSlot, cursor.part].some((v) => Number(v) > 4294967295)) invalid("before");
  return { market, receipts, cursor, pinned: !!cut };
}

async function tradeCut(db: ReadableDatabase, page: ReturnType<typeof parsePage>): Promise<Cut> {
  const pinned = page?.pinned;
  const coverage = pinned ? "max(through_checkpoint)::text FROM chain_read_v1.blast_pnl_receipt_coverage"
    : "through_checkpoint::text FROM chain_read_v1.blast_pnl_receipt_coverage LIMIT 1";
  const { rows: [high] } = await db.read<Cut>(`SELECT market_checkpoint::text AS market,
    coalesce((SELECT ${coverage}),'0') AS receipts
    FROM chain_read_v1.watermark`);
  if (!high?.market || high.receipts === "0") throw new SocialRouteError("service_unavailable");
  const { market, receipts } = page ?? high;
  if (BigInt(market) > BigInt(high.market) || BigInt(receipts) > BigInt(high.receipts)) invalid("before");
  return { market, receipts };
}

// Membership and custody checks precede pagination. Only the initial coin read
// prices every matching fill so its totals stay fixed while paging. No account, linked-wallet or ownership lookup.
async function trades(db: ReadableDatabase, address: string, page: ReturnType<typeof parsePage>, coin?: string, scopeKey = address): Promise<WalletTrades> {
  const { market, receipts } = await tradeCut(db, page);
  const before = page?.cursor;
  const summarize = !!coin && !before;
  const order = "a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC";
  const fills = `SELECT a.activity_id AS id, a.digest, a.timestamp_ms::text, a.kind, a.venue, a.coin_type,
    coalesce(a.symbol, meta.symbol, split_part(a.coin_type, '::', 3)) AS symbol,
    coalesce(a.decimals, meta.decimals) AS decimals, coalesce(b.coin_amount, a.coin_amount)::text AS coin_atoms,
    coalesce(b.quote_type, s.quote_type, a.quote_type) AS quote_type, q.symbol AS quote_symbol, q.decimals AS quote_decimals,
    coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_atoms,
    CASE WHEN b.checkpoint IS NOT NULL OR s.checkpoint IS NOT NULL THEN 'wallet' ELSE 'gross' END AS settlement,
    ${TRADE_USD}::text AS usd_value,
    ${summarize ? `row_number() OVER (ORDER BY ${order}) AS ordinal,` : ""}
    concat_ws(':', a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part) AS cursor
  FROM (
    SELECT a.activity_id, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.actor,
      a.digest, a.kind, a.venue, c.coin_type, c.symbol, c.decimals, a.coin_amount, a.quote_type, a.quote_amount, a.usd_value
    FROM chain_read_v1.activity a
    CROSS JOIN LATERAL (
      SELECT p.sale_token AS coin_type, p.sale_symbol AS symbol, p.sale_decimals AS decimals
      FROM ${PUBLIC_PRESALES} p WHERE p.presale_id = a.presale_id
      UNION ALL
      SELECT p.sale_token, p.sale_symbol, p.sale_decimals FROM ${PUBLIC_PRESALES} p
      WHERE a.presale_id IS NULL AND p.sale_token = a.coin_type
      UNION ALL
      SELECT a.coin_type, NULL::text, NULL WHERE a.presale_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token = a.coin_type)
        AND EXISTS (SELECT 1 FROM chain_read_v1.pools pool WHERE pool.venue = 'blast_curve'
          AND pool.coin_type = a.coin_type AND pool.quote_type IS NOT NULL
          AND ${liveOriginSql("pool.coin_type", "pool.quote_type")})
      LIMIT 1
    ) c
    WHERE a.actor = $1 AND a.product = 'market' AND a.kind IN ('trade_buy','trade_sell')
      AND a.checkpoint <= least($2::bigint, $3::bigint) AND ${WALLET_ACTIVITY} AND NOT ${UNSOLD_LEFTOVER}
      ${coin ? `AND c.coin_type = $${before ? 10 : 5}` : ""}
      ${before ? `AND a.timestamp_ms <= $5::bigint AND (a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part)
        < ($5::bigint, $6::bigint, $7::bigint, $8::bigint, $9::bigint)` : ""}
    ${summarize ? "" : `ORDER BY ${order} LIMIT $4`}
  ) a
  ${TRADE_EVIDENCE_JOIN} AND a.checkpoint <= $3::bigint
  LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s ON a.checkpoint <= $3::bigint
    AND (a.checkpoint,a.tx_slot,a.event_slot,a.part)=(s.checkpoint,s.tx_slot,s.event_slot,s.part)
  LEFT JOIN chain_read_v1.coins meta ON meta.coin_type = a.coin_type
  LEFT JOIN LATERAL (
    SELECT symbol, decimals FROM chain_read_v1.coin_metadata
    WHERE coin_type = coalesce(b.quote_type, s.quote_type, a.quote_type) OFFSET 0
  ) q ON TRUE
  ${summarize ? "" : `ORDER BY ${order}`}`;
  const sql = summarize
    ? `SELECT * FROM (
         WITH fills AS MATERIALIZED (${fills})
         SELECT fills.*, CASE WHEN ordinal = 1 THEN (${summarySql}) END AS summary FROM fills
       ) page ORDER BY ordinal LIMIT $4`
    : fills;
  const { rows } = await db.read<Row>(sql,
  [address, market, receipts, WALLET_TRADE_LIMIT + 1,
    ...(before ? [before.timestampMs, before.checkpoint, before.txSlot, before.eventSlot, before.part] : []), ...(coin ? [coin] : []), ...(summarize ? [parQuoteTypes()] : [])]);
  const next = rows.length > WALLET_TRADE_LIMIT ? [scopeKey, market, receipts, rows[WALLET_TRADE_LIMIT - 1]!.cursor].join(".") : null;
  return walletTradesSchema.parse({
    address, scope: "indexed_blast_trades", market_through: market, receipts_through: receipts,
    ...(summarize && { summary: rows[0]?.summary ?? [] }),
    trades: rows.slice(0, WALLET_TRADE_LIMIT).map(({ cursor, ordinal, summary, ...fill }) => {
      void ordinal;
      void summary;
      void cursor;
      return fill;
    }),
    next,
  });
}

export function pinnedTrades(db: ReadableDatabase, address: string, through: string) {
  return trades(db, address, parsePage(address, new URLSearchParams({ through })));
}

export function createWalletTradesRoute(kit: SocialRouteKit, chain: () => ReadableDatabase) {
  const cache = createReadCache<WalletTrades>(SHARED_READ_TTL_MS, 128);
  return kit.route(
    { name: "GET /api/social/wallets/{address}/trades", auth: "none", bucket: "social_read_portfolio", cache: "public-fresh" },
    async (ctx) => {
      if (!ctx.trading) throw new SocialRouteError("not_found");
      const url = new URL(ctx.request.url);
      const address = routeParams(SOCIAL_WALLET_TRADES_PATH, url.pathname)?.address;
      if (!isSuiAddress(address)) invalid("address");
      const params = new URLSearchParams(url.search);
      const coin = params.has("coin") ? parseMarketCoin(params) : undefined;
      params.delete("coin");
      // A bounded cursor identifies both the wallet and the coin, even for long Move types.
      const scope = coin ? "coin_" + createHash("sha256").update(address + ":" + coin).digest("base64url") : address;
      const page = parsePage(address, params, scope);
      const body = await cache.read(address + url.search, () => trades(chain(), address, page, coin, scope));
      return ctx.json(body);
    },
  );
}
