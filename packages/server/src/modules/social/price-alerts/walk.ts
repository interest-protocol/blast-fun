import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { readSizedTrades, type SizedTradesPage, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { AlertTrade } from "./reach.ts";

/** A checkpoint and its time. */
export type Mark = Readonly<{ checkpoint: number; ms: number }>;

// The columns are named by their table: a bare name in ORDER BY is the text that is selected, and "100" comes before "99".
const markSql = (rest: string) => `SELECT h.checkpoint::text, h.timestamp_ms::text FROM chain_read_v1.checkpoint_headers h ${rest} LIMIT 1`;
const MARK_SQL = {
  checkpoint: markSql("WHERE h.checkpoint >= $1::bigint ORDER BY h.checkpoint"),
  timestamp_ms: markSql("WHERE h.timestamp_ms >= $1::bigint ORDER BY h.timestamp_ms, h.checkpoint"),
  newest: markSql("WHERE h.checkpoint >= $1::bigint ORDER BY h.checkpoint DESC"),
};

/**
 * The newest trade of a coin ($1), of one pool if it says which ($2), that came before an event ($3 to $5) and no later than
 * a time ($6), as the replica lists them. That list says where a trade is, not what it was worth.
 */
const LISTED_SQL = `SELECT l.checkpoint::text, l.tx_slot::text, l.event_slot::text, l.timestamp_ms::text FROM (
    (SELECT s.checkpoint, s.tx_slot::bigint, s.event_slot::bigint, s.timestamp_ms FROM chain_read_v1.dex_swap_volume s
     WHERE s.coin_type = $1 AND ($2::text IS NULL OR s.pool_id = $2) AND s.timestamp_ms <= $6::bigint AND (s.checkpoint, s.tx_slot::bigint, s.event_slot::bigint) < ($3::bigint, $4::bigint, $5::bigint)
     ORDER BY s.timestamp_ms DESC, s.checkpoint DESC, s.tx_slot DESC, s.event_slot DESC LIMIT 1)
    UNION ALL
    (SELECT a.checkpoint, a.tx_slot, a.event_slot, a.timestamp_ms FROM chain_read_v1.activity a
     WHERE a.coin_type = $1 AND $2::text IS NULL AND a.venue = 'blast_curve' AND a.timestamp_ms <= $6::bigint AND (a.checkpoint, a.tx_slot, a.event_slot) < ($3::bigint, $4::bigint, $5::bigint)
     ORDER BY a.timestamp_ms DESC, a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC LIMIT 1)
  ) l ORDER BY l.checkpoint DESC, l.tx_slot DESC, l.event_slot DESC LIMIT 1`;
[...Object.values(MARK_SQL), LISTED_SQL].forEach(assertChainReadThroughViews);

/** The first checkpoint that the replica has from a number or a time on, or its newest. Null when it has none there. */
export async function readMark(db: ReadableDatabase, of: keyof typeof MARK_SQL, least: number): Promise<Mark | null> {
  const found = (await db.read<{ checkpoint: string; timestamp_ms: string }>(MARK_SQL[of], [least])).rows[0];
  return found ? { checkpoint: Number(found.checkpoint), ms: Number(found.timestamp_ms) } : null;
}

type Listed = Readonly<{ checkpoint: string; tx_slot: string; event_slot: string; timestamp_ms: string }>;

export async function readListedBefore(db: ReadableDatabase, coinType: string, source: TradeSource, before: string, throughMs: number): Promise<Listed | null> {
  const poolId = "poolKey" in source ? source.poolKey.slice(source.poolKey.indexOf(":") + 1) : null;
  return (await db.read<Listed>(LISTED_SQL, [coinType, poolId, ...before.split(":").slice(0, 3), throughMs])).rows[0] ?? null;
}

export class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

/** Trades that do not go back in time one by one, such as a page served twice: which of them an alert still needs cannot be told. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

/** An engine that has not got as far as the end of the walk or its last trade. Trades that another one gave would be missing. */
export class EngineBehind extends Error {
  override readonly name = "PriceAlertEngineBehind";
}

/** Before every trade there is. */
const START_OF_CHAIN = "1:0:0:0";
/** Turns that try to read one trade before the walk goes on without it: with those on the newest trades between them, a minute's. */
export const TRADE_TRIES = 5;
/** Trades that one walk leaves out before it gives up on all that is left of it. */
const MOST_LEFT_OUT = 10;

export type WalkPlan = Readonly<{
  coinType: string;
  source: TradeSource;
  /** Where it begins: before this checkpoint, or at the newest trade there is. */
  end: Mark | null;
  /** How far back it goes. */
  backTo: number;
  /** Trades in the first page of a turn, and in the largest. */
  limits: Readonly<{ first: number; max: number }>;
  /** Takes each page, newest first. */
  onTrades: (trades: readonly AlertTrade[]) => void;
  /** Takes the times within which a trade may be missing. */
  onMissing: (fromMs: number, throughMs: number) => void;
}>;

type Page = SizedTradesPage & Readonly<{ checkpoint: number; servedMs: number }>;

/** Asked before each page after the first of a turn: whether there may be another. */
type More = () => boolean;

/**
 * A way back through a coin's trades, newest first, from an end to a time. It can take many turns: each goes on from the last
 * trade of the one before, so however many trades there are, also within one millisecond, it gets there. Pages are given on
 * as they are read, and not kept.
 *
 * A page that cannot be read is asked for in smaller parts, down to the one trade that is at fault. A walk that has an end
 * tries that one for `TRADE_TRIES` turns. After that it goes on without it and says from when on something may be missing,
 * because waiting for it would hold up its alerts for good.
 */
export class Walk {
  /** Every trade from here up to `through` was given on, or said to be missing. Infinity when nothing was read yet. */
  from: number;
  /** Every trade before here is in it or older. More may come of this very millisecond. */
  through: number;
  /** Trades it was given, and those it left out. */
  count = 0;
  leftOut = 0;
  readonly #plan: WalkPlan;
  readonly #market: MarketDataDependencies;
  readonly #replica: () => ReadableDatabase;
  #before: string | undefined;
  /** Turns that ended at the same trade. */
  #tries = 0;

  constructor(plan: WalkPlan, market: MarketDataDependencies, replica: () => ReadableDatabase) {
    this.#plan = plan;
    this.#market = market;
    this.#replica = replica;
    this.#before = plan.end ? `${plan.end.checkpoint}:0:0:0` : undefined;
    this.through = plan.end?.ms ?? Infinity;
    this.from = this.through + 1;
  }

  get done(): boolean { return this.from <= this.#plan.backTo; }

  /** Goes on until it is done or no other page may be read. One always is. Throws what it cannot get past yet. */
  async go(more: More): Promise<void> {
    const { limits } = this.#plan;
    let limit = this.#tries ? 1 : limits.first;
    /** Pages grow until one fails: from there on they only get smaller, which gets to a trade that cannot be read soonest. */
    let most = limits.max;
    let failed: Readonly<{ error: unknown }> | null;
    do {
      failed = await this.#step(limit).then(() => null, (error: unknown) => ({ error }));
      if (!failed) limit = Math.min(5 * limit, most);
      else if (limit > 1) limit = most = Math.floor(limit / 5) || 1;
      else if (await this.#getsPast(more)) [failed, most] = [null, limits.max];
      else throw failed.error;
    } while (!this.done && more());
    if (failed && !this.done) throw failed.error;
  }

  /** Whether it can go on though one trade could not be read. */
  async #getsPast(more: More): Promise<boolean> {
    this.#tries += 1;
    return this.#plan.end !== null && this.#tries >= TRADE_TRIES && more() && this.#leaveOut(more);
  }

  /** Reads the next older page. */
  async #step(limit: number): Promise<void> {
    await this.#take(await this.#page(limit, this.#before));
    // Once it had to leave out one trade, it does not wait as long for the next.
    if (!this.leftOut) this.#tries = 0;
  }

  async #take({ trades, reachMs, archivedBefore: cut, servedMs }: Page): Promise<void> {
    const { onTrades, onMissing } = this.#plan;
    checkOrder(trades, this.#before, this.from === Infinity ? servedMs : this.from - 1);
    if (this.through === Infinity) this.through = servedMs;
    this.from = Math.min(this.from, this.through + 1);
    // From before the cut only some are left. Those happened all the same.
    onTrades(trades);
    this.count += trades.length;
    const last = cut ? trades.findLast(({ cursor }) => compareEventCursors(cursor, cut) >= 0) : trades.at(-1);
    if (last) {
      this.#before = last.cursor;
      // Others of its millisecond may follow.
      this.from = last.timestampMs + 1;
    }
    if (reachMs === null) this.from = 0;
    if (this.done || !cut) return;
    // The last archived trade came no later than the last archived checkpoint, or than the next one that the replica has.
    const mark = await readMark(this.#replica(), "checkpoint", Number(cut.split(":")[0]) - 1);
    if (mark) this.from = Math.min(this.from, mark.ms + 1);
    if (this.done) return;
    onMissing(0, this.from - 1);
    this.from = 0;
  }

  /**
   * Goes on without the trade that cannot be read, if that one is at fault and not the engine: it answers for this coin, and
   * still not for that trade. Where it is comes from the replica's list. When the list does not have it, all from there back to
   * the last trade that it has may be missing, and when it has none, everything.
   */
  async #leaveOut(more: More): Promise<boolean> {
    const { coinType, source, onMissing } = this.#plan;
    await this.#page(1, START_OF_CHAIN);
    if (!more()) return false;
    if (!(await isAtFault(this.#step(1)))) return true;
    const listed = this.leftOut < MOST_LEFT_OUT ? await readListedBefore(this.#replica(), coinType, source, this.#before!, this.from - 1) : null;
    if (listed && !more()) return false;
    this.leftOut += 1;
    if (!listed) {
      onMissing(0, this.from - 1);
      this.from = 0;
      return true;
    }
    const { checkpoint, tx_slot, event_slot } = listed;
    const listedMs = Number(listed.timestamp_ms);
    const after = `${checkpoint}:${tx_slot}:${Number(event_slot) + 1}:0`;
    if (!(await isAtFault(this.#page(1, after)))) {
      onMissing(listedMs, this.from - 1);
      this.#before = after;
    } else {
      onMissing(listedMs, listedMs);
      this.#before = `${checkpoint}:${tx_slot}:${event_slot}:0`;
      this.from = listedMs + 1;
    }
    return true;
  }

  /** A page of trades, and the checkpoint and time up to which its engine had them all. */
  async #page(limit: number, before: string | undefined): Promise<Page> {
    const read = await readSizedTrades(this.#plan.source, { limit, before }, this.#market);
    const { checkpoint, timestampMs: servedMs } = read.provenance;
    if (read.status === "unavailable" || read.data.kind === "refused" || checkpoint === null || servedMs === null) throw new TradesUnavailable();
    if (Math.max(this.#plan.end?.checkpoint ?? 0, Number(before?.split(":")[0] ?? 0)) > checkpoint) throw new EngineBehind();
    return { ...read.data.value, checkpoint, servedMs };
  }
}

/** Whether an engine cannot give some trades. Anything else that goes wrong says nothing about them, and is thrown. */
async function isAtFault(read: Promise<unknown>): Promise<boolean> {
  try {
    await read;
    return false;
  } catch (error) {
    if (error instanceof TradesUnavailable || error instanceof TradesUnclear) return true;
    throw error;
  }
}

function checkOrder(trades: SizedTradesPage["trades"], before: string | undefined, throughMs: number): void {
  let [newer, latest] = [before, throughMs];
  for (const { cursor, timestampMs } of trades) {
    if (timestampMs > latest || (newer && compareEventCursors(cursor, newer) >= 0)) throw new TradesUnclear();
    [newer, latest] = [cursor, timestampMs];
  }
}
