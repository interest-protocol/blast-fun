import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { SOCIAL_WALLET_TRADES_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { WALLET_TRADE_LIMIT, walletTradesSchema, type WalletTrades } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { TEST_SUI_COIN_TYPES_SQL } from "../read-model/blast-launch-coins.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { decodeActivityCursor } from "../activity/read.ts";
import { createReadCache, SHARED_READ_TTL_MS } from "../read-cache.ts";
import type { SocialRouteKit } from "../route-kit/route.ts";
import { SETTLED_AT_STAMP_USD, TRADE_EVIDENCE_JOIN, WALLET_ACTIVITY } from "./trade-evidence.ts";

type Cut = { market: string; receipts: string };
type Row = WalletTrades["trades"][number] & { cursor: string };

function invalid(parameter: string): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter } });
}

function parsePage(address: string, params: URLSearchParams) {
  if (params.size === 0) return null;
  const cut = params.get("through");
  if (cut !== null && !/^[1-9]\d{0,18}$/.test(cut)) invalid("through");
  if (params.size === 1 && cut) {
    return { market: cut, receipts: cut, cursor: null, pinned: true };
  }
  const raw = params.get("before");
  if (params.size !== (cut ? 2 : 1) || !raw || raw.length > 200) invalid("before");
  const [scope, market, receipts, token, ...extra] = raw.split(".");
  if (scope !== address || !market || !receipts || !token || extra.length) invalid("before");
  if (![market, receipts].every((v) => /^(0|[1-9][0-9]{0,18})$/.test(v))) invalid("before");
  if (cut && (market !== cut || receipts !== cut)) invalid("through");
  const cursor = decodeActivityCursor(token);
  if (BigInt(cursor.checkpoint) > BigInt(market) || BigInt(cursor.checkpoint) > BigInt(receipts) ||
    [cursor.txSlot, cursor.eventSlot, cursor.part].some((v) => Number(v) > 4294967295)) invalid("before");
  return { market, receipts, cursor, pinned: !!cut };
}

// Membership and custody checks precede pagination. Payment details and metadata
// join only the requested fills. No account, linked-wallet or ownership lookup.
async function trades(db: ReadableDatabase, address: string, page: ReturnType<typeof parsePage>): Promise<WalletTrades> {
  const pinned = page?.pinned;
  const coverage = pinned ? "max(through_checkpoint)::text FROM chain_read_v1.blast_pnl_receipt_coverage"
    : "through_checkpoint::text FROM chain_read_v1.blast_pnl_receipt_coverage LIMIT 1";
  const publicQuote = pinned ? `AND coalesce(p.quote_type NOT IN (${TEST_SUI_COIN_TYPES_SQL}), true)` : "";
  const publicCoin = pinned ? `c.coin_type NOT IN (${TEST_SUI_COIN_TYPES_SQL}) AND` : "";
  const excluded = pinned ? TEST_SUI_COIN_TYPES_SQL : `'${CREATE_TEST_SUI_QUOTE_TYPE}'`;
  const { rows: [high] } = await db.read<Cut>(`SELECT market_checkpoint::text AS market,
    coalesce((SELECT ${coverage}),'0') AS receipts
    FROM chain_read_v1.watermark`);
  if (!high?.market || high.receipts === "0") throw new SocialRouteError("service_unavailable");
  const { market, receipts } = page ?? high;
  if (BigInt(market) > BigInt(high.market) || BigInt(receipts) > BigInt(high.receipts)) invalid("before");
  const before = page?.cursor;
  const { rows } = await db.read<Row>(`SELECT a.activity_id AS id, a.digest, a.timestamp_ms::text, a.kind, a.venue, a.coin_type,
    coalesce(a.symbol, meta.symbol, split_part(a.coin_type, '::', 3)) AS symbol,
    coalesce(a.decimals, meta.decimals) AS decimals, coalesce(b.coin_amount, a.coin_amount)::text AS coin_atoms,
    coalesce(b.quote_type, s.quote_type, a.quote_type) AS quote_type, q.symbol AS quote_symbol, q.decimals AS quote_decimals,
    coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_atoms,
    CASE WHEN b.checkpoint IS NOT NULL OR s.checkpoint IS NOT NULL THEN 'wallet' ELSE 'gross' END AS settlement,
    (CASE WHEN b.checkpoint IS NOT NULL THEN b.usd_value WHEN s.checkpoint IS NOT NULL
      THEN coalesce(s.usd_value, ${SETTLED_AT_STAMP_USD}) ELSE a.usd_value END)::text AS usd_value,
    concat_ws(':', a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part) AS cursor
  FROM (
    SELECT a.activity_id, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.actor,
      a.digest, a.kind, a.venue, c.coin_type, c.symbol, c.decimals, a.coin_amount, a.quote_type, a.quote_amount, a.usd_value
    FROM chain_read_v1.activity a
    CROSS JOIN LATERAL (
      SELECT p.sale_token AS coin_type, p.sale_symbol AS symbol, p.sale_decimals AS decimals
      FROM ${PUBLIC_PRESALES} p WHERE p.presale_id = a.presale_id ${publicQuote}
      UNION ALL
      SELECT p.sale_token, p.sale_symbol, p.sale_decimals FROM ${PUBLIC_PRESALES} p
      WHERE a.presale_id IS NULL AND p.sale_token = a.coin_type ${publicQuote}
      UNION ALL
      SELECT a.coin_type, NULL::text, NULL WHERE a.presale_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token = a.coin_type)
        AND EXISTS (SELECT 1 FROM chain_read_v1.pools pool WHERE pool.venue = 'blast_curve'
          AND pool.coin_type = a.coin_type AND pool.quote_type NOT IN (${excluded}))
      LIMIT 1
    ) c
    WHERE ${publicCoin} a.actor = $1 AND a.product = 'market' AND a.kind IN ('trade_buy','trade_sell')
      AND a.checkpoint <= least($2::bigint, $3::bigint) AND ${WALLET_ACTIVITY}
      ${before ? `AND a.timestamp_ms <= $5::bigint AND (a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part)
        < ($5::bigint, $6::bigint, $7::bigint, $8::bigint, $9::bigint)` : ""}
    ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC LIMIT $4
  ) a
  ${TRADE_EVIDENCE_JOIN} AND a.checkpoint <= $3::bigint
  LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s ON a.checkpoint <= $3::bigint
    AND (a.checkpoint,a.tx_slot,a.event_slot,a.part)=(s.checkpoint,s.tx_slot,s.event_slot,s.part)
  LEFT JOIN chain_read_v1.coins meta ON meta.coin_type = a.coin_type
  LEFT JOIN LATERAL (
    SELECT symbol, decimals FROM chain_read_v1.coin_metadata
    WHERE coin_type = coalesce(b.quote_type, s.quote_type, a.quote_type) OFFSET 0
  ) q ON TRUE
  ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC`,
  [address, market, receipts, WALLET_TRADE_LIMIT + 1,
    ...(before ? [before.timestampMs, before.checkpoint, before.txSlot, before.eventSlot, before.part] : [])]);
  const next = rows.length > WALLET_TRADE_LIMIT ? [address, market, receipts, rows[WALLET_TRADE_LIMIT - 1]!.cursor].join(".") : null;
  return walletTradesSchema.parse({
    address, scope: "indexed_blast_trades", market_through: market, receipts_through: receipts,
    trades: rows.slice(0, WALLET_TRADE_LIMIT).map(({ cursor, ...fill }) => {
      void cursor;
      return fill;
    }),
    next,
  });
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
      const page = parsePage(address, url.searchParams);
      const body = await cache.read(address + url.search, () => trades(chain(), address, page));
      return ctx.json(body);
    },
  );
}
