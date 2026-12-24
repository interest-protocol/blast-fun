import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { HISTORY_RESPONSE, routedHistorySchema, type RoutedHistory } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { readReceipt } from "./reconcile-swap.ts";

type Row = { checkpoint: string; floor_cp: string; proof: unknown };

// The replica exposes one completed interval per sender. Its low checkpoint
// may be partial, so use it only as a real cursor back to the public archive.
export async function indexedContinuation(
  database: () => ReadableDatabase, address: string, upper: number, limit = HISTORY_RESPONSE,
): Promise<RoutedHistory | undefined> {
  return (await indexedRange(database, address, upper, limit))?.page;
}

export async function indexedRange(database: () => ReadableDatabase, address: string, upper: number, limit = HISTORY_RESPONSE) {
  try {
    const { rows } = await database().read<Row>(
      `SELECT checkpoint::text AS checkpoint, floor_cp::text AS floor_cp, proof
       FROM chain_read_v1.wallet_route_history AS h
       WHERE owner = decode(substr($1, 3), 'hex') AND $2::bigint > floor_cp
         AND $2::bigint <= finished AND h.checkpoint <= $2
       ORDER BY h.checkpoint DESC, h.ordinal ASC LIMIT $3`,
      [address, upper, limit + 1],
    );
    const bounds = range(rows, upper, limit);
    return bounds && receipts(rows, bounds, upper, address);
  } catch {
    // Migrations, replica outages and unrecognized records all leave the
    // existing, rate-limited archive path available. Never cache a miss.
    return undefined;
  }
}

function range(rows: Row[], upper: number, limit: number) {
  if (!rows.length || Number(rows[0].checkpoint) !== upper) return;
  const floor = Number(rows[0].floor_cp);
  if (!Number.isSafeInteger(floor) || floor < 0 || floor >= upper) return;
  const overflow = rows[limit];
  const boundary = overflow ? Number(overflow.checkpoint) : floor;
  if (!Number.isSafeInteger(boundary) || boundary < floor || boundary >= upper) return;
  if (!overflow && floor && Number(rows.at(-1)?.checkpoint) !== floor) return;
  return { floor, boundary };
}

function boundaryProof(row: Row, address: string, cp: number) {
  const anchor = readReceipt(row.proof, address);
  return anchor?.checkpoint === cp ? { digest: anchor.digest, time: Date.parse(anchor.timestamp) } : null;
}

function receipts(rows: Row[], { floor, boundary }: { floor: number; boundary: number }, upper: number, address: string) {
  const trades: RoutedHistory["trades"] = [];
  const seen = new Set<string>();
  let prior = upper;
  let checked = 0;
  let anchor = null;
  for (const row of rows) {
    const cp = Number(row.checkpoint);
    if (!Number.isSafeInteger(cp) || cp > prior || cp < boundary || Number(row.floor_cp) !== floor) return;
    if (cp === boundary) {
      // A checkpoint can span pages. Its timestamp is common to all its
      // transactions, but none of its fills belong in this range.
      anchor = boundaryProof(row, address, cp);
      break;
    }
    if (row.proof == null) return;
    prior = cp;
    checked++;
    const parsed = readReceipt(row.proof, address);
    if (!parsed) continue;
    if (parsed.checkpoint !== cp) return;
    if (seen.has(parsed.digest)) continue;
    seen.add(parsed.digest);
    trades.push(parsed);
  }
  const page = routedHistorySchema.parse({ scope: "single_router_history", through: upper,
    address, trades, skipped: checked - trades.length, next: boundary ? address + "." + boundary : null });
  return { page, anchor, atFloor: boundary === floor };
}
