import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { COIN_THESIS_CHANGE_PCT_MAX, type CoinThesisSharedStamp, type ThesisPosition } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { SIGNED_TRADE, TRADE_PAYMENT_JOINS, TRADE_USD, WALLET_ACTIVITY } from "@blast/server/modules/social/portfolio/trade-evidence.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

/** The most trades of the coin since the post read for one wallet. A wallet with more has no answer, never part of one. */
const TRADES_PER_WALLET = 1_000;
const TRADE_KINDS = ["trade_buy", "trade_sell"];

/**
 * $1-$7 parallel arrays, a row per thesis and stamped wallet: the thesis, the wallet, the coin, the stamp's
 * checkpoint and time, the post's time, the coin's decimals. $8 the trade kinds, $9 the most trades per wallet, $10
 * whether to say when each wallet last traded the coin at all (`newest`), as its profit is of the same trades or of none. Per
 * thesis, in one statement: whether every wallet is synced and its trades are all read, what they hold now, and what is
 * known to have moved it. A trade the wallet receipts have not reached is not read yet: only they tell a wallet's own
 * sale from one of a vault it runs.
 *
 * `early` is what they traded between the stamp's sync cut and the post, so a buy the index had not read yet when
 * its buyer wrote is part of the position they wrote from. After the post: a sale is one the wallet signed or was
 * paid for (`SIGNED_TRADE`, never what a route kept or a vault it runs sold), and a plain send has one other wallet on its other side
 * (`counterparty`; a lock or a pool is none), outside the stamped ones and not a burn address.
 */
export const POSITIONS_SQL = `SELECT k.thesis_id::text AS thesis_id, bool_and(ws.status IS NOT DISTINCT FROM 'ready' AND t.trades <= $9 AND NOT coalesce(t.unread, false)) AS ready,
    coalesce(sum(wb.balance), 0)::text AS held, coalesce(sum(t.early), 0)::text AS early,
    coalesce(sum(t.bought), 0)::text AS bought, coalesce(sum(t.sold), 0)::text AS sold, max(t.sold_at_ms)::text AS sold_at_ms,
    CASE WHEN bool_and(coalesce(t.sales_priced, true))
      THEN trim_scale(round(sum(t.sold_usd) * 10::numeric ^ k.decimals / nullif(sum(t.sold), 0), 18))::text END AS sold_price_usd,
    coalesce(sum(m.sent), 0)::text AS sent, coalesce(jsonb_object_agg(k.owner, n.at_ms) FILTER (WHERE n.at_ms IS NOT NULL), '{}') AS newest
  FROM unnest($1::uuid[], $2::text[], $3::text[], $4::bigint[], $5::bigint[], $6::bigint[], $7::int[])
    AS k(thesis_id, owner, coin_type, from_checkpoint, from_ms, posted_ms, decimals)
  LEFT JOIN chain_read_v1.wallet_sync ws ON ws.owner = k.owner
  LEFT JOIN chain_read_v1.wallet_balances wb ON wb.owner = k.owner AND wb.coin_type = k.coin_type
  CROSS JOIN LATERAL (
    SELECT count(*) AS trades, bool_or(r.unread) AS unread, sum(CASE r.kind WHEN 'trade_buy' THEN r.atoms ELSE -r.atoms END) FILTER (WHERE r.at_ms <= k.posted_ms) AS early,
      sum(r.atoms) FILTER (WHERE r.at_ms > k.posted_ms AND r.kind = 'trade_buy') AS bought,
      sum(r.atoms) FILTER (WHERE r.at_ms > k.posted_ms AND r.kind = 'trade_sell') AS sold,
      sum(r.usd) FILTER (WHERE r.at_ms > k.posted_ms AND r.kind = 'trade_sell') AS sold_usd,
      bool_and(r.usd IS NOT NULL) FILTER (WHERE r.at_ms > k.posted_ms AND r.kind = 'trade_sell') AS sales_priced,
      max(r.at_ms) FILTER (WHERE r.at_ms > k.posted_ms AND r.kind = 'trade_sell') AS sold_at_ms
    FROM (
      SELECT a.kind, a.timestamp_ms AS at_ms, coalesce(b.coin_amount, a.coin_amount) AS atoms, ${TRADE_USD} AS usd,
        a.checkpoint > coalesce((SELECT through_checkpoint FROM chain_read_v1.blast_pnl_receipt_coverage LIMIT 1), 0) AS unread
      FROM chain_read_v1.activity a
      ${TRADE_PAYMENT_JOINS}
      WHERE a.actor = k.owner AND a.coin_type = k.coin_type AND a.kind = ANY($8::text[])
        AND a.timestamp_ms >= k.from_ms AND a.checkpoint > k.from_checkpoint
        AND NOT ${UNSOLD_LEFTOVER} AND ${WALLET_ACTIVITY}
        AND (a.kind = 'trade_buy' OR b.checkpoint IS NOT NULL OR s.checkpoint IS NOT NULL OR (${SIGNED_TRADE}) IS TRUE)
      ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC
      LIMIT $9 + 1
    ) r
  ) t
  CROSS JOIN LATERAL (
    SELECT sum(d.sent) AS sent FROM chain_read_v1.blast_pnl_receipt_movements d
    WHERE d.owner = k.owner AND d.coin_type = k.coin_type AND d.checkpoint > k.from_checkpoint AND d.timestamp_ms > k.posted_ms
      AND d.sent > 0 AND d.received = 0 AND d.counterparty IS NOT NULL AND d.counterparty <> d.owner AND NOT d.custody_ambiguous
      AND d.counterparty NOT IN ('0x' || repeat('0', 64), '0x' || repeat('0', 60) || 'dead')
      AND NOT EXISTS (SELECT 1 FROM unnest($1::uuid[], $2::text[]) own(thesis_id, owner) WHERE own.thesis_id = k.thesis_id AND own.owner = d.counterparty)
      AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity traded WHERE traded.actor = d.owner AND traded.coin_type = d.coin_type
        AND traded.timestamp_ms = d.timestamp_ms AND traded.digest = d.digest AND traded.kind IN ('trade_buy', 'trade_sell', 'trade_unresolved'))
  ) m
  LEFT JOIN LATERAL (
    SELECT a.timestamp_ms AS at_ms FROM chain_read_v1.activity a
    WHERE $10 AND a.actor = k.owner AND a.coin_type = k.coin_type AND a.kind IN ('trade_buy', 'trade_sell', 'trade_unresolved')
    ORDER BY a.timestamp_ms DESC LIMIT 1
  ) n ON true
  GROUP BY k.thesis_id, k.decimals`;
assertChainReadThroughViews(POSITIONS_SQL);

export type PositionEvidence = Readonly<{
  ready: boolean; held: string; early: string; bought: string; sold: string; sold_at_ms: string | null; sold_price_usd: string | null; sent: string;
  /** When each wallet last traded the coin, by address; one that never did is not in it. Empty unless asked for. */
  newest: Readonly<Record<string, number>>;
}>;

/** What the wallets show at the post itself: they hold what the stamp says and nothing has moved. */
export const untouched = (stamp: Pick<CoinThesisSharedStamp, "balance_atoms">): PositionEvidence =>
  ({ ready: true, held: stamp.balance_atoms, early: "0", bought: "0", sold: "0", sold_at_ms: null, sold_price_usd: null, sent: "0", newest: {} });

const least = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * The word for a position, measured against what the author held at the post. Under 5% either way they still hold.
 * Their balance says how much is gone; only a known sale makes it "sold", and only a known send "moved", so coins that
 * left another way read `left`. Under 1% left is none.
 */
export function thesisPositionOf(stamp: Pick<CoinThesisSharedStamp, "balance_atoms" | "eligibility">, now: PositionEvidence): ThesisPosition | null {
  if (!now.ready) return null;
  const held = BigInt(now.held);
  const start = BigInt(stamp.balance_atoms) + BigInt(now.early);
  if (start <= 0n) {
    if (held > 0n) return { state: "holds" };
    return stamp.eligibility === null ? null : { state: "left" };
  }
  const pctOf = (atoms: bigint) => Math.min(Number((atoms * 100n) / start), COIN_THESIS_CHANGE_PCT_MAX);
  const added = pctOf(least(BigInt(now.bought), held - start));
  if (added >= 5) return { state: "added", pct: added };
  const sold = pctOf(least(BigInt(now.sold), start - held));
  const none = held * 100n < start;
  const sale = { sold_at_ms: now.sold_at_ms === null ? null : Number(now.sold_at_ms), sold_price_usd: now.sold_price_usd };
  if (none && sold >= 95) return { state: "sold", ...sale };
  if (sold >= 5) return { state: "sold_part", pct: sold, ...sale };
  if (!none) return { state: "holds" };
  return { state: pctOf(BigInt(now.sent)) >= 5 ? "moved" : "left" };
}

export type PositionAsk = Readonly<{
  thesis_id: string; coin_type: string; posted_ms: number; wallets: readonly string[];
  stamp: Pick<CoinThesisSharedStamp, "as_of_checkpoint" | "as_of_ms" | "balance_atoms" | "decimals">;
}>;

/**
 * Whether the trades between the stamp's cut and the post are surely missing from its balance. The cut is the lowest of
 * its wallets', so with several wallets one that was ahead may already have them, unless the balance is empty. When it
 * can't be told, such trades leave the thesis without an answer.
 */
const missesEarly = ({ wallets, stamp }: PositionAsk) => wallets.length === 1 || stamp.balance_atoms === "0";

/** Each asked thesis's evidence (`POSITIONS_SQL`), by thesis id. Trades count for nothing while `hiddenKinds` hides them. */
export async function readPositionEvidence(
  db: ReadableDatabase,
  asked: readonly PositionAsk[],
  hiddenKinds: readonly string[],
  withNewest = false,
): Promise<ReadonlyMap<string, PositionEvidence>> {
  const keys = asked.flatMap((ask) => ask.wallets.map((wallet) => ({ ...ask, wallet })));
  if (keys.length === 0) return new Map();
  const { rows } = await db.read<PositionEvidence & Readonly<{ thesis_id: string }>>(POSITIONS_SQL, [
    keys.map((key) => key.thesis_id),
    keys.map((key) => key.wallet),
    keys.map((key) => key.coin_type),
    keys.map((key) => key.stamp.as_of_checkpoint),
    keys.map((key) => key.stamp.as_of_ms),
    keys.map((key) => key.posted_ms),
    keys.map((key) => key.stamp.decimals),
    TRADE_KINDS.filter((kind) => !hiddenKinds.includes(kind)),
    TRADES_PER_WALLET,
    withNewest,
  ]);
  const early = new Set(asked.filter(missesEarly).map((ask) => ask.thesis_id));
  return new Map(rows.map((row) => [row.thesis_id, { ...row, ready: row.ready && (row.early === "0" || early.has(row.thesis_id)) }]));
}
