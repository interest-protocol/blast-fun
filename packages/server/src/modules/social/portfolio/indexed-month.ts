import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { WINDOW_EVENTS, type RoutedHistory, type RoutedReceipt } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { readReceipt } from "./reconcile-swap.ts";

const MAX_ROWS = 3600;
type Row = {
  through_cp: string; finished: string; floor_cp: string;
  checkpoint: string | null; ordinal: string | null; proof: unknown;
};

// A single statement sees both sides of the archive handover together. The
// live view also emits bounds for a covered wallet with no new positions.
const MONTH = `WITH bounds AS (
  SELECT owner, through_cp, finished, floor_cp FROM chain_read_v1.wallet_route_live
  WHERE owner = decode(substr($1, 3), 'hex') AND through_cp >= $2::bigint AND floor_cp < $2 LIMIT 1
)
SELECT b.through_cp::text, b.finished::text, b.floor_cp::text,
  r.checkpoint::text, r.ordinal::text, r.proof
FROM bounds b
LEFT JOIN LATERAL (
  SELECT checkpoint, ordinal, proof FROM chain_read_v1.wallet_route_history
    WHERE owner = b.owner AND finished = b.finished AND floor_cp = b.floor_cp AND checkpoint <= $2
  UNION ALL
  SELECT checkpoint, ordinal, proof FROM chain_read_v1.wallet_route_live
    WHERE owner = b.owner AND checkpoint > b.finished AND checkpoint <= $2
  ORDER BY checkpoint DESC, ordinal ASC LIMIT $3
) r ON TRUE
ORDER BY r.checkpoint DESC, r.ordinal ASC`;

function boundary(row: Row, cut: number) {
  const high = Number(row.through_cp);
  const completed = Number(row.finished);
  const floor = Number(row.floor_cp);
  if (![high, completed, floor].every(Number.isSafeInteger) ||
    high < cut || high < completed || completed <= 0 || floor < 0 || floor > completed || floor >= cut) return;
  return floor;
}

/** Never use a partial floor checkpoint, sparse balances or the last swap as proof of freshness. */
export async function indexedMonth(db: ReadableDatabase, address: string, cut: number, start: number, end: number) {
  if (!Number.isSafeInteger(cut) || cut <= 0 || start >= end) return null;
  const { rows } = await db.read<Row>(MONTH, [address, cut, MAX_ROWS + 1]);
  const first = rows[0];
  if (!first) return null;
  const floor = boundary(first, cut);
  if (floor === undefined) return null;
  const month = decodeMonth(rows, address, cut, start, end, floor);
  return month && Buffer.byteLength(JSON.stringify(month)) <= 3_500_000 ? month : null;
}

function readPosition(row: Row, address: string, previous: number, ordinal: bigint | undefined, floor: number) {
  const cp = Number(row.checkpoint);
  if (!Number.isSafeInteger(cp) || cp > previous || cp < floor || row.ordinal === null) return null;
  const order = BigInt(row.ordinal);
  if (cp === previous && ordinal !== undefined && order <= ordinal) return null;
  const trade = readReceipt(row.proof, address);
  return trade && trade.checkpoint === cp ? { cp, order, trade } : null;
}

function validTime(ms: number, time: number, sameCheckpoint: boolean) {
  return ms > 0 && (sameCheckpoint ? ms === time : ms <= time);
}

function decodeMonth(rows: readonly Row[], address: string, cut: number, start: number, end: number, floor: number) {
  const trades: RoutedReceipt[] = [];
  const seen = new Set<string>();
  let previous = cut;
  let time = end;
  let ordinal: bigint | undefined;
  for (const row of rows) {
    if (row.checkpoint === null && rows.length === 1 && row.proof === null && row.ordinal === null) break;
    const position = readPosition(row, address, previous, ordinal, floor);
    if (!position || seen.has(position.trade.digest)) return null;
    const { cp, order, trade } = position;
    const ms = Date.parse(trade.timestamp);
    if (!validTime(ms, time, cp === previous)) return null;
    if (ms <= start) return { address, through: cut, after_ms: ms, trades };
    if (cp === floor || trades.length >= MAX_ROWS) return null;
    previous = cp;
    ordinal = order;
    time = ms;
    seen.add(trade.digest);
    trades.push(trade);
  }
  // Zero alone attests exhaustive archive history without a dated anchor.
  return floor === 0 && rows.length <= MAX_ROWS ? { address, through: cut, after_ms: 0, trades } : null;
}

/** A verified prefix is enough to open Trades. Leave the entire first
 * excluded checkpoint to the cursor, including any fills on both sides
 * of the limit. A dense first checkpoint needs the archive event cursor. */
export async function indexedRecent(db: ReadableDatabase, address: string, cut: number, end: number): Promise<RoutedHistory | null> {
  if (!Number.isSafeInteger(cut) || cut <= 0) return null;
  const { rows } = await db.read<Row>(MONTH, [address, cut, WINDOW_EVENTS + 1]);
  const first = rows[0];
  const floor = first && boundary(first, cut);
  if (!first || floor === undefined) return null;
  const overflow = rows[WINDOW_EVENTS];
  const lower = overflow ? Number(overflow.checkpoint) : floor;
  if (!Number.isSafeInteger(lower) || lower < floor || (lower && Number(first.checkpoint) <= lower)) return null;
  const count = lower ? rows.findIndex(row => Number(row.checkpoint) === lower) : rows.length;
  if (count < 0) return null;
  const prefix = decodeMonth(rows.slice(0, count), address, cut, 0, end, 0);
  if (!prefix) return null;
  return { scope: "single_router_history", address, through: cut, trades: prefix.trades, skipped: 0,
    next: lower ? address + "." + lower : null };
}
