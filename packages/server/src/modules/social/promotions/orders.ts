import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  PROMOTION_HOLD_MS,
  PROMOTION_HOLDS_PER_BUYER,
  type LivePromotion,
  type PromotionRecord,
  type PromotionState,
} from "@blast/core/modules/social/contracts/promotions.ts";

/**
 * The promoted-coin orders (`mission_control_promoted_coin`, migration 0183).
 * One row is one order, and its id is the gas pool's reservation id, so the
 * order names the transaction that pays for it before the money moves.
 *
 * Every write goes through the owning module. Every read filters by the clock,
 * so a day that ran out stops showing even before `sweep` relabels it.
 */
export type PromotedOrders = ModuleTransaction<"launchpad-promoted">;

type OrderRow = Readonly<{
  id: string;
  coin_key: string;
  buyer_address: string;
  amount_mist: string;
  state: PromotionState;
  digest: string | null;
  started_at: Date | null;
  ends_at: Date | null;
  pulled_reason: string | null;
}>;

const COLUMNS = "id, coin_key, buyer_address, amount_mist, state, digest, started_at, ends_at, pulled_reason";

export function promotionRecordOf(row: OrderRow): PromotionRecord {
  return {
    promotion_id: row.id,
    coin_key: row.coin_key,
    state: row.state,
    price_mist: row.amount_mist,
    digest: row.digest,
    started_at_ms: row.started_at === null ? null : row.started_at.getTime(),
    ends_at_ms: row.ends_at === null ? null : row.ends_at.getTime(),
    pulled_reason: row.pulled_reason,
  };
}

/**
 * Relabels what the clock has already settled: a hold nobody paid becomes
 * `expired`, a paid day that ran out becomes `ended`. Reads do not depend on
 * it — they filter by the clock too — but it keeps the live index small and
 * frees the coin to be bought again.
 */
export async function sweepPromotions(orders: PromotedOrders, now: Date): Promise<void> {
  await orders.write(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = CASE WHEN state = 'held' THEN 'expired' ELSE 'ended' END,
            holds_until = NULL,
            updated_at = $1::timestamptz
      WHERE (state = 'held' AND holds_until <= $1::timestamptz)
         OR (state = 'paid' AND ends_at <= $1::timestamptz)`,
    [now],
  );
}

/** What the coins holding a paid spot are right now, earliest payer first. */
export async function readLivePromotions(db: ReadableDatabase, now: Date): Promise<readonly LivePromotion[]> {
  const { rows } = await db.read<{ coin_key: string; started_at: Date; ends_at: Date }>(
    `SELECT coin_key, started_at, ends_at
       FROM mission_control_promoted_coin
      WHERE state = 'paid' AND started_at <= $1::timestamptz AND ends_at > $1::timestamptz
      ORDER BY started_at, id
      LIMIT 32`,
    [now],
  );
  return rows.map((row) => ({ coinKey: row.coin_key, startedAtMs: row.started_at.getTime(), endsAtMs: row.ends_at.getTime() }));
}

/**
 * How many spots are taken and when the next one frees up, for the buyer's own
 * read: what the Promote control shows before anyone pays.
 */
export async function readPromotionOffer(db: ReadableDatabase, now: Date): Promise<Readonly<{ taken: number; freeAtMs: number | null }>> {
  const { rows } = await db.read<{ taken: string; free_at: Date | null }>(
    `SELECT count(*)::text AS taken, min(ends_at) AS free_at
       FROM mission_control_promoted_coin
      WHERE (state = 'paid' AND started_at <= $1::timestamptz AND ends_at > $1::timestamptz)
         OR (state = 'held' AND holds_until > $1::timestamptz)`,
    [now],
  );
  const row = rows[0];
  return { taken: Number(row?.taken ?? 0), freeAtMs: row?.free_at?.getTime() ?? null };
}

/** What a buyer asking for a spot needs to know, read under one transaction. */
export type PromotionOpening = Readonly<{
  /** Spots taken right now: paid days covering the clock, plus holds still open. */
  taken: number;
  /** When the earliest taken spot frees up, for the refusal. */
  freeAtMs: number | null;
  /** The buyer's own open hold on this coin, which a second ask reuses. */
  ownHold: PromotionRecord | null;
  /** Anyone's live spot or open hold on this coin, the buyer's own hold aside. */
  coinTaken: boolean;
  /** The buyer's open holds, on any coin. */
  holds: number;
}>;

export async function readPromotionOpening(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; now: Date }>,
): Promise<PromotionOpening> {
  const { rows } = await orders.read<OrderRow & { holds_until: Date | null }>(
    `SELECT ${COLUMNS}, holds_until
       FROM mission_control_promoted_coin
      WHERE (state = 'paid' AND started_at <= $1::timestamptz AND ends_at > $1::timestamptz)
         OR (state = 'held' AND holds_until > $1::timestamptz)`,
    [request.now],
  );
  const ownHold = rows.find((row) => row.state === "held" && row.coin_key === request.coinKey && row.buyer_address === request.buyer);
  const ends = rows.flatMap((row) => (row.ends_at === null ? [] : [row.ends_at.getTime()]));
  return {
    taken: rows.length,
    freeAtMs: ends.length === 0 ? null : Math.min(...ends),
    ownHold: ownHold ? promotionRecordOf(ownHold) : null,
    coinTaken: rows.some((row) => row.coin_key === request.coinKey && row !== ownHold),
    holds: rows.filter((row) => row.state === "held" && row.buyer_address === request.buyer).length,
  };
}

/** Whether this buyer may open one more hold. */
export const holdsAvailable = (opening: PromotionOpening) => opening.holds < PROMOTION_HOLDS_PER_BUYER;

/**
 * Writes the hold a payment is built against. The row exists before the
 * transaction is built, so the id the gas pool reserves is already the order's.
 */
export async function holdPromotion(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; amountMist: bigint; priceVersion: string; now: Date }>,
): Promise<PromotionRecord> {
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `INSERT INTO mission_control_promoted_coin
       (coin_key, buyer_address, amount_mist, price_version, state, holds_until, created_at, updated_at)
     VALUES ($1, $2, $3::bigint, $4, 'held', $5::timestamptz + ($6 || ' milliseconds')::interval, $5::timestamptz, $5::timestamptz)
     RETURNING ${COLUMNS}`,
    [request.coinKey, request.buyer, request.amountMist.toString(), request.priceVersion, request.now, String(PROMOTION_HOLD_MS)],
  );
  const row = rows[0];
  if (!row) throw new Error("Promotion hold wrote no row");
  return promotionRecordOf(row);
}

/** Gives up a hold whose payment could not be built, so the coin is free at once. */
export async function releasePromotionHold(orders: PromotedOrders, id: string, now: Date): Promise<void> {
  await orders.write(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'expired', holds_until = NULL, updated_at = $2::timestamptz
      WHERE id = $1::uuid AND state = 'held'`,
    [id, now],
  );
}

/**
 * Turns a hold into the paid day the chain confirmed. The digest is unique
 * across the table, so one payment can never buy two spots, and only a `held`
 * row moves — a second settle of the same order changes nothing.
 */
export async function settlePromotion(
  orders: PromotedOrders,
  request: Readonly<{ id: string; digest: string; hours: number; now: Date }>,
): Promise<PromotionRecord | null> {
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'paid', digest = $2, holds_until = NULL,
            started_at = $3::timestamptz,
            ends_at = $3::timestamptz + ($4 || ' hours')::interval,
            updated_at = $3::timestamptz
      WHERE id = $1::uuid AND state = 'held'
      RETURNING ${COLUMNS}`,
    [request.id, request.digest, request.now, String(request.hours)],
  );
  const row = rows[0];
  return row ? promotionRecordOf(row) : null;
}

/** One order, for its buyer's own read and for settling. */
export async function readPromotion(orders: PromotedOrders, id: string): Promise<(PromotionRecord & Readonly<{ buyer: string }>) | null> {
  const { rows } = await orders.read<OrderRow>(
    `SELECT ${COLUMNS} FROM mission_control_promoted_coin WHERE id = $1::uuid`,
    [id],
  );
  const row = rows[0];
  return row ? { ...promotionRecordOf(row), buyer: row.buyer_address } : null;
}

/** A buyer's own promotions, newest first. */
export async function readBuyerPromotions(db: ReadableDatabase, buyer: string): Promise<readonly PromotionRecord[]> {
  const { rows } = await db.read<OrderRow>(
    `SELECT ${COLUMNS} FROM mission_control_promoted_coin
      WHERE buyer_address = $1 AND state <> 'expired'
      ORDER BY created_at DESC LIMIT 50`,
    [buyer],
  );
  return rows.map(promotionRecordOf);
}

/**
 * An operator taking a promotion down, with the reason the buyer is shown.
 * The day stops at once; what is owed back is settled by hand, because a
 * refund is money leaving the treasury and no route sends that.
 */
export async function pullPromotion(
  orders: PromotedOrders,
  request: Readonly<{ id: string; reason: string; now: Date }>,
): Promise<PromotionRecord | null> {
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'pulled', pulled_reason = $2, updated_at = $3::timestamptz,
            ends_at = GREATEST($3::timestamptz, started_at + interval '1 millisecond')
      WHERE id = $1::uuid AND state = 'paid'
      RETURNING ${COLUMNS}`,
    [request.id, request.reason, request.now],
  );
  const row = rows[0];
  return row ? promotionRecordOf(row) : null;
}
