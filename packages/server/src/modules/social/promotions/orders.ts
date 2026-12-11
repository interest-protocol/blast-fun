import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SponsorExecutionOutcome } from "@blast/server/modules/sponsor/executions.ts";
import type { SponsorReservationState } from "@blast/server/modules/sponsor/reservations.ts";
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

/**
 * What a sponsor reservation's own row already says about its payment, with no
 * fullnode call: `paid` when the chain settled it successfully, `lost` when it
 * can never be paid now, `unknown` while it is still in flight. The gas pool's
 * execute route settles a reservation itself, so `executed` is the ordinary way
 * a paid promotion arrives here, not an edge case.
 */
export function recordedPayment(
  reservation: Readonly<{ state: SponsorReservationState; outcome: SponsorExecutionOutcome | null }>,
): "paid" | "lost" | "unknown" {
  switch (reservation.state) {
    case "executed":
      return reservation.outcome?.status === "success" ? "paid" : "lost";
    case "submitted":
    case "unconfirmed":
      return "unknown";
    // `failed_execution` included: a transaction that did not execute moved no
    // SUI, whatever its outcome row says, so no day is owed for it.
    default:
      return "lost";
  }
}

/** Whether this buyer may open one more hold. */
export const holdsAvailable = (opening: PromotionOpening) => opening.holds < PROMOTION_HOLDS_PER_BUYER;

/**
 * The lock every claim takes, so two buyers can never be sold the fifth of
 * four spots. A number of this table's own, written here rather than derived,
 * so it is the same in every process and every release. Advisory locks share
 * one space across the cluster: nothing else may use this number.
 */
const PROMOTION_CLAIM_LOCK = 4_681_221_903_765_344_297n;

export type PromotionClaim =
  | Readonly<{ status: "held"; order: PromotionRecord }>
  | Readonly<{ status: "refused"; reason: "already_promoted" | "no_spot"; freeAtMs: number | null }>;

/**
 * Takes a spot for this coin, or says why not — the cap, the coin and the
 * buyer's own open holds all decided under one lock, with the hold written
 * before it is released. Checking the cap and then inserting in two
 * transactions would let two buyers past a last free spot and take 25 SUI for
 * a spot that does not exist.
 *
 * A buyer who already holds this coin gets that hold back, so asking twice
 * never opens a second order.
 */
export async function claimPromotionSpot(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; amountMist: bigint; priceVersion: string; spots: number; now: Date }>,
): Promise<PromotionClaim> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [PROMOTION_CLAIM_LOCK.toString()]);
  await sweepPromotions(orders, request.now);
  const opening = await readPromotionOpening(orders, request);
  if (opening.ownHold) return { status: "held", order: opening.ownHold };
  if (opening.coinTaken) return { status: "refused", reason: "already_promoted", freeAtMs: opening.freeAtMs };
  if (opening.taken >= request.spots || !holdsAvailable(opening)) {
    return { status: "refused", reason: "no_spot", freeAtMs: opening.freeAtMs };
  }
  return { status: "held", order: await holdPromotion(orders, request) };
}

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

/**
 * Stretches a hold to cover the window in which its payment can still execute.
 * The gas pool refuses a reservation at or after its expiry, so a hold that
 * outlives the reservation cannot be paid after it lapses — without this, a
 * buyer could sign in time, land on chain, and find the order already expired.
 */
export async function extendPromotionHold(orders: PromotedOrders, id: string, until: Date, now: Date): Promise<void> {
  await orders.write(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET holds_until = GREATEST(holds_until, $2::timestamptz), updated_at = $3::timestamptz
      WHERE id = $1::uuid AND state = 'held'`,
    [id, until, now],
  );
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
