import { createHash } from "node:crypto";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { accountHistorySchema, HISTORY_LIMIT, type HistoryEvent } from "@blast/core/modules/social/contracts/account-history.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { decodeActivityCursor } from "../activity/read.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";

// Preserve the app's hidden-sale policy. A curve pool identifies its launch
// even before display metadata arrives, including after graduation.
const HISTORY_COINS = `(
  SELECT presale_id, sale_token AS coin_type, coalesce(sale_symbol, split_part(sale_token, '::', 3)) AS symbol,
    sale_decimals AS decimals FROM ${SHOWN_PRESALES} shown
  UNION ALL
  SELECT NULL::text, curve.coin_type, coalesce(meta.symbol, split_part(curve.coin_type, '::', 3)), meta.decimals
  FROM (SELECT DISTINCT coin_type FROM chain_read_v1.pools WHERE venue = 'blast_curve') curve
  LEFT JOIN chain_read_v1.coins meta ON meta.coin_type = curve.coin_type
  WHERE NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token = curve.coin_type)
)`;

type Row = HistoryEvent & { cursor: string };
type Bounds = { market: string | null; presale: string | null };

function invalid(): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "before" } });
}

/** Pin both pipelines and the wallet set throughout paging. Reauthorize independently on each request. */
function page(params: URLSearchParams, hash: string, market: string, presale: string) {
  const values = params.getAll("before");
  if (!values.length) return { market, presale, before: null };
  if (values.length !== 1 || values[0]!.length > 200) invalid();
  const [scope, m, p, cursor, ...rest] = values[0]!.split(".");
  if (rest.length || scope !== hash || !m || !p || !cursor) invalid();
  if (![m, p].every((part) => /^[0-9]{1,19}$/.test(part))) invalid();
  if (BigInt(m) > BigInt(market) || BigInt(p) > BigInt(presale)) invalid();
  const before = decodeActivityCursor(cursor);
  if (BigInt(before.checkpoint) > 9223372036854775807n) invalid();
  return { market: m, presale: p, before };
}

/** Bounded newest-first scan per verified actor. The same coin keeps its identity after graduation. */
export async function accountHistory(db: ReadableDatabase, addresses: readonly string[], params: URLSearchParams) {
  const wallets = [...new Set(addresses)].sort();
  const hash = createHash("sha256").update(wallets.join(",")).digest("hex").slice(0, 32);
  const { rows: [high] } = await db.read<Bounds>(
    "SELECT market_checkpoint::text AS market, presale_checkpoint::text AS presale FROM chain_read_v1.watermark",
  );
  if (!high?.market || !high.presale) throw new SocialRouteError("service_unavailable");
  const { market, presale, before } = page(params, hash, high.market, high.presale);
  const { rows } = await db.read<Row>(`SELECT a.activity_id AS id, a.actor AS wallet, a.timestamp_ms::text AS timestamp_ms,
    a.kind, a.digest, a.coin_type, a.symbol, a.decimals, a.coin_amount::text AS coin_atoms,
    a.quote_type, a.quote_amount::text AS quote_atoms, a.quote_refund::text AS refund_atoms,
    a.venue, a.usd_value::text AS usd_value,
    concat_ws(':', a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part) AS cursor
  FROM unnest($1::text[]) AS w(address)
  CROSS JOIN LATERAL (
    SELECT e.activity_id, e.actor, e.timestamp_ms, e.checkpoint, e.tx_slot, e.event_slot, e.part,
      e.kind, e.digest, c.coin_type, c.symbol, c.decimals, e.coin_amount, e.quote_type, e.quote_amount,
      e.quote_refund, e.venue, e.usd_value
    FROM chain_read_v1.activity e
    JOIN (
      SELECT launch.*, key.lookup FROM ${HISTORY_COINS} launch
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[launch.presale_id, launch.coin_type], NULL)) AS key(lookup)
    ) c ON c.lookup = coalesce(e.presale_id, e.coin_type)
    WHERE e.actor = w.address AND e.kind IN ('trade_buy','trade_sell','presale_commit','presale_claim')
      AND e.checkpoint <= CASE WHEN e.kind IN ('trade_buy','trade_sell') THEN $2::bigint ELSE $3::bigint END
      ${before ? `AND e.timestamp_ms <= $5::bigint AND (e.timestamp_ms, e.checkpoint, e.tx_slot, e.event_slot, e.part)
        < ($5::bigint, $6::bigint, $7::bigint, $8::bigint, $9::bigint)` : ""}
    ORDER BY e.timestamp_ms DESC, e.checkpoint DESC, e.tx_slot DESC, e.event_slot DESC, e.part DESC
    LIMIT $4
  ) a
  ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC
  LIMIT $4`, [wallets, market, presale, HISTORY_LIMIT + 1,
    ...(before ? [before.timestampMs, before.checkpoint, before.txSlot, before.eventSlot, before.part] : [])]);
  const next = rows.length > HISTORY_LIMIT ? [hash, market, presale, rows[HISTORY_LIMIT - 1]!.cursor].join(".") : null;
  const events = rows.slice(0, HISTORY_LIMIT).map(({ cursor, ...event }) => {
    void cursor;
    return event;
  });
  return accountHistorySchema.parse({ scope: "blast_trades_and_presales", events, next });
}
