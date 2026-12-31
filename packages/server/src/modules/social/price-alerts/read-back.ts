import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { readSizedTrades, type SizedTradesPage, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { AlertTrade } from "./reach.ts";

// The columns are named by their table: a bare name in ORDER BY is the text that is selected, and "100" comes before "99".
const CHECKPOINT_TIME_SQL = `SELECT h.timestamp_ms::text FROM chain_read_v1.checkpoint_headers h
  WHERE h.checkpoint >= $1::bigint ORDER BY h.checkpoint LIMIT 1`;
assertChainReadThroughViews(CHECKPOINT_TIME_SQL);

/** The time of a checkpoint, or of the next one that the replica has. Null when it has none. */
export async function readCheckpointMs(db: ReadableDatabase, checkpoint: number): Promise<number | null> {
  const found = (await db.read<{ timestamp_ms: string }>(CHECKPOINT_TIME_SQL, [checkpoint])).rows[0];
  return found ? Number(found.timestamp_ms) : null;
}

/** An engine cannot give some trades, or has not got as far as the ones that were asked for. */
export class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

/** Trades that do not go back in time one by one, such as a page served twice: which of them an alert still needs cannot be told. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

/** Trades that an alert needs were archived. */
export class TradesArchived extends Error {
  override readonly name = "PriceAlertTradesArchived";
}

const START_OF_CHAIN = "0:0:0:0";

/** Where a coin's unread trades begin, going back: with the last one before this trade, and none of them is from this time or later. */
export type Place = Readonly<{ before: string; toMs: number }>;

export type ReadBackPlan = Readonly<{
  source: TradeSource;
  /** Null for the newest trade there is. */
  start: Place | null;
  /** The time that it goes back to. */
  backTo: number;
  /** Trades in the first page, and in the largest. */
  limits: Readonly<{ first: number; max: number }>;
  /** Takes each page, newest first. */
  onTrades: (trades: readonly AlertTrade[]) => void;
  /** Asked before each page: whether it may be read. */
  more: () => boolean;
}>;

export type ReadBack = Readonly<{
  /** Where the trades begin that it did not get to. Null when it got to all of them, or not even to the newest. */
  rest: Place | null;
  /** From the newest on: the time up to which the engine had every trade, null when none answered. More may come of this very millisecond. */
  throughMs: number | null;
  /** Trades that were read. */
  count: number;
  /** Why it stopped, unless it got to all of them or may read no more. */
  error: unknown;
}>;

/**
 * Reads a coin's trades back, newest first. A page that cannot be read is asked for in smaller parts, down to the one trade
 * that is at fault, and there it stops. Nothing is ever passed over: what it did not get to is what it answers as the rest.
 */
export async function readBack({ source, start, backTo, limits, onTrades, more }: ReadBackPlan, market: MarketDataDependencies, replica: () => ReadableDatabase): Promise<ReadBack> {
  let rest = start;
  let throughMs: number | null = null;
  let count = 0;
  let limit = limits.first;
  /** Pages grow until one fails: from there on they only get smaller, which gets to a trade that cannot be read soonest. */
  let most = limits.max;
  let error: unknown;
  while ((!rest || rest.toMs > backTo) && more()) {
    error = undefined;
    try {
      const page = await readPage(source, limit, rest, market);
      // Of those from before the archive's end only some are left. They happened all the same.
      onTrades(page.trades);
      const next = await placeAfter(page, rest, replica);
      if (!rest) throughMs = page.servedMs;
      rest = next;
      count += page.trades.length;
      if (page.archivedBefore) {
        error = new TradesArchived();
        break;
      }
      limit = Math.min(5 * limit, most);
    } catch (failed) {
      error = failed;
      if (limit === 1) break;
      limit = most = Math.floor(limit / 5) || 1;
    }
  }
  if (rest && rest.toMs <= backTo) return { rest: null, throughMs, count, error: undefined };
  return { rest, throughMs, count, error };
}

type Page = SizedTradesPage & Readonly<{ servedMs: number }>;

/** A page of trades that go on from a place, and the time up to which its engine had them all. */
async function readPage(source: TradeSource, limit: number, start: Place | null, market: MarketDataDependencies): Promise<Page> {
  const read = await readSizedTrades(source, { limit, before: start?.before }, market);
  const { checkpoint, timestampMs: servedMs } = read.provenance;
  if (read.status === "unavailable" || read.data.kind === "refused" || checkpoint === null || servedMs === null) throw new TradesUnavailable();
  // This engine has not got that far: trades that others already gave would be missing.
  if (start && Number(start.before.split(":")[0]) > checkpoint) throw new TradesUnavailable();
  let [newer, latest] = start ? [start.before, start.toMs - 1] : [null, servedMs];
  for (const { cursor, timestampMs } of read.data.value.trades) {
    if (timestampMs > latest || (newer && compareEventCursors(cursor, newer) >= 0)) throw new TradesUnclear();
    [newer, latest] = [cursor, timestampMs];
  }
  return { ...read.data.value, servedMs };
}

/** Where the trades begin that come after a page. */
async function placeAfter({ trades, reachMs, archivedBefore: cut, servedMs }: Page, start: Place | null, replica: () => ReadableDatabase): Promise<Place> {
  if (cut) {
    // The last archived one came no later than the last archived checkpoint, or than the next one that the replica has, or
    // than the first trade that is left after them.
    const endMs = await readCheckpointMs(replica(), Number(cut.split(":")[0]) - 1) ?? Infinity;
    const nextMs = trades.findLast(({ cursor }) => compareEventCursors(cursor, cut) >= 0)?.timestampMs ?? Infinity;
    return { before: start && compareEventCursors(start.before, cut) < 0 ? start.before : cut, toMs: 1 + Math.min(start ? start.toMs - 1 : servedMs, endMs, nextMs) };
  }
  const last = trades.at(-1);
  if (reachMs === null || !last) return { before: START_OF_CHAIN, toMs: 0 };
  // Others of the last one's millisecond may follow.
  return { before: last.cursor, toMs: last.timestampMs + 1 };
}
