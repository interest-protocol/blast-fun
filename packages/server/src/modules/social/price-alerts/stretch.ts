import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { readSizedTrades, type SizedTradesPage, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { Stretch } from "./reach.ts";

/** A checkpoint and its time. */
export type Mark = Readonly<{ checkpoint: number; ms: number }>;

const markSql = (of: "checkpoint" | "timestamp_ms") =>
  `SELECT checkpoint::text, timestamp_ms::text FROM chain_read_v1.checkpoint_headers WHERE ${of} >= $1::bigint ORDER BY ${of}, checkpoint LIMIT 1`;
const MARK_SQL = { checkpoint: markSql("checkpoint"), timestamp_ms: markSql("timestamp_ms") };
Object.values(MARK_SQL).forEach(assertChainReadThroughViews);

/** The first checkpoint that the replica has from a number or a time on, or null when it has none yet. */
export async function readMark(db: ReadableDatabase, of: keyof typeof MARK_SQL, least: number): Promise<Mark | null> {
  const found = (await db.read<{ checkpoint: string; timestamp_ms: string }>(MARK_SQL[of], [least])).rows[0];
  return found ? { checkpoint: Number(found.checkpoint), ms: Number(found.timestamp_ms) } : null;
}

export class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

/** Trades that do not go back in time one by one, such as a page served twice: which of them an alert still needs cannot be told. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

type Trades = SizedTradesPage["trades"];

/** A page of trades, and the time up to which its engine had them all. */
async function readPage(source: TradeSource, limit: number, before: string | undefined, market: MarketDataDependencies) {
  const read = await readSizedTrades(source, { limit, before }, market);
  const { checkpoint, timestampMs: servedMs } = read.provenance;
  if (read.status === "unavailable" || read.data.kind === "refused" || checkpoint === null || servedMs === null) throw new TradesUnavailable();
  // This engine has not got that far: trades that others already gave would be missing.
  if (before && Number(before.split(":")[0]) > checkpoint) throw new TradesUnavailable();
  return { ...read.data.value, servedMs };
}

function checkOrder(trades: Trades, last: Trades[number] | undefined, before: string | undefined, through: number): void {
  let [newer, latest] = [last?.cursor ?? before, last?.timestampMs ?? through];
  for (const { cursor, timestampMs } of trades) {
    if (timestampMs > latest || (newer && compareEventCursors(cursor, newer) >= 0)) throw new TradesUnclear();
    [newer, latest] = [cursor, timestampMs];
  }
}

export type StretchPlan = Readonly<{
  source: TradeSource;
  /** Where it ends: before this checkpoint, or at the newest trade there is. */
  end: Mark | null;
  /** How far back it should go. */
  backTo: number;
  /** Trades in its first page, and in the largest. */
  limits: Readonly<{ first: number; max: number }>;
  /** Asked before each read after the first: whether there may be another. */
  more: () => boolean;
}>;

/**
 * Reads a coin's trades back from an end, newest first, until they go back far enough or no more pages are allowed. A page that
 * cannot be read is asked for in smaller parts, so one bad trade costs only the alerts that need it. What was read before
 * something failed is good, so it is answered along with the error. `from` is Infinity if that is nothing.
 */
export async function readStretch(
  { source, end, backTo, limits, more }: StretchPlan,
  market: MarketDataDependencies,
  replica: () => ReadableDatabase,
): Promise<Stretch & Readonly<{ error?: unknown }>> {
  const trades: Trades[number][] = [];
  const edge = end ? `${end.checkpoint}:0:0:0` : undefined;
  let through = end?.ms;
  let from = Infinity;
  let lostBefore = 0;

  let limit = limits.first;
  /** Pages grow until one fails: from there on they only get smaller, which gets to a trade that cannot be read soonest. */
  let grows = true;

  /** The next older page. */
  async function next() {
    for (;;) {
      try {
        const page = await readPage(source, limit, trades.at(-1)?.cursor ?? edge, market);
        // The engine has every trade from the cut on. What it may still have from before that has gaps.
        const { archivedBefore: cut } = page;
        const held = cut ? page.trades.filter(({ cursor }) => compareEventCursors(cursor, cut) >= 0) : page.trades;
        checkOrder(held, trades.at(-1), edge, through ?? page.servedMs);
        if (grows) limit = Math.min(5 * limit, limits.max);
        return { ...page, held };
      } catch (error) {
        if (limit === 1 || !more()) throw error;
        limit = Math.max(1, Math.floor(limit / 5));
        grows = false;
      }
    }
  }

  /** Goes back over what was archived: the trades from the cut on are all there. */
  async function passCut(cut: string): Promise<void> {
    const lastGone = Number(cut.split(":")[0]) - 1;
    const mark = await readMark(replica(), "checkpoint", lastGone);
    if (!mark) throw new TradesUnavailable();
    from = Math.min(from, mark.ms + 1);
    if (from <= backTo) return;
    // A later checkpoint says only that the last archived one came no later: whether anything is lost cannot be told yet.
    if (mark.checkpoint !== lastGone) throw new TradesUnavailable();
    lostBefore = mark.ms + 1;
    from = 0;
    through = Math.max(through!, mark.ms);
  }

  try {
    for (;;) {
      const page = await next();
      through ??= page.servedMs;
      from = Math.min(from, through + 1);
      const { held, archivedBefore: cut } = page;
      trades.push(...held);
      // Others of the oldest one's millisecond may follow.
      if (held.length) from = held.at(-1)!.timestampMs + 1;
      if (page.reachMs === null) from = 0;
      if (from > backTo && cut) await passCut(cut);
      if (from <= backTo || !more()) return { trades, from, through, lostBefore };
    }
  } catch (error) {
    return { trades, from, through: through ?? 0, lostBefore, error };
  }
}
