import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { PromotionSettings } from "@blast/server/config/runtime-config.ts";
import type { SponsorExecutionOutcome } from "@blast/server/modules/sponsor/executions.ts";
import type { SponsorReservationState } from "@blast/server/modules/sponsor/reservations.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import {
  PROMOTION_HOLD_MS,
  PROMOTION_HOLDS_PER_BUYER,
  promotionRenewable,
  type LivePromotion,
  type PromotionOffer,
  type PromotionRecord,
  type PromotionRefusal,
  type PromotionState,
} from "@blast/core/modules/social/contracts/promotions.ts";

import type { RefundOwed } from "./refund-payment.ts";

/**
 * The promoted-coin orders (`mission_control_promoted_coin`, migration 0219).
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
  price_version: string;
  hours: number;
  state: PromotionState;
  digest: string | null;
  started_at: Date | null;
  ends_at: Date | null;
  pulled_reason: string | null;
}>;

const COLUMNS = "id, coin_key, buyer_address, amount_mist, price_version, hours, state, digest, started_at, ends_at, pulled_reason";

export function promotionRecordOf(row: OrderRow): PromotionRecord {
  return {
    promotion_id: row.id,
    coin_key: row.coin_key,
    state: row.state,
    price_version: row.price_version,
    hours: row.hours,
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

/**
 * What the coins holding a paid spot are right now, earliest payer first. A coin
 * paid for again has a second row that starts when the first ends; it is one
 * promotion here, ending when the last paid day does. Each day is seated by its
 * own start, so once a renewed day begins it follows the coins already running.
 */
export async function readLivePromotions(db: ReadableDatabase, now: Date): Promise<readonly LivePromotion[]> {
  const { rows } = await db.read<{ coin_key: string; started_at: Date; ends_at: Date }>(
    `SELECT coin_key, min(started_at) AS started_at, max(ends_at) AS ends_at
       FROM mission_control_promoted_coin
      WHERE state = 'paid' AND ends_at > $1::timestamptz
      GROUP BY coin_key
     HAVING min(started_at) <= $1::timestamptz
      ORDER BY min(started_at), coin_key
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
       FROM (
         -- A coin holds one spot, however many days are paid for it.
         SELECT max(ends_at) AS ends_at
           FROM mission_control_promoted_coin
          -- No start predicate on purpose. A day settled a millisecond from now,
          -- or stamped by an instance whose clock runs ahead, still occupies its
          -- spot: counting it only once its start has passed would sell a fifth
          -- spot that does not exist.
          WHERE (state = 'paid' AND ends_at > $1::timestamptz)
             OR (state = 'held' AND holds_until > $1::timestamptz)
          GROUP BY coin_key
       ) spots`,
    [now],
  );
  const row = rows[0];
  return { taken: Number(row?.taken ?? 0), freeAtMs: row?.free_at?.getTime() ?? null };
}

/** Today's price list and the free spots, as the buyer's own read and the coin page show them. */
export function promotionOfferOf(
  settings: Pick<PromotionSettings, "priceMist" | "priceVersion" | "hours" | "spots">,
  { taken, freeAtMs }: Awaited<ReturnType<typeof readPromotionOffer>>,
): PromotionOffer {
  return {
    price_mist: settings.priceMist.toString(),
    price_version: settings.priceVersion,
    hours: settings.hours,
    spots: settings.spots,
    taken: Math.min(taken, settings.spots),
    free_at_ms: taken >= settings.spots ? freeAtMs : null,
  };
}

/** What a buyer asking for a spot needs to know, read under one transaction. */
export type PromotionOpening = Readonly<{
  /** Spots taken right now: the coins with a paid day or a hold still open. */
  taken: number;
  /** When the earliest taken spot frees up, for the refusal. */
  freeAtMs: number | null;
  /** The buyer's own open hold on this coin, which a second ask reuses. */
  ownHold: PromotionRecord | null;
  /** Somebody else is paying for this coin right now. */
  coinHeld: boolean;
  /** When this coin's last paid day ends; null while it holds no spot. */
  coinEndsAtMs: number | null;
  /** The buyer's open holds, on any coin. */
  holds: number;
  /** Holds this buyer let run out in the last ten minutes. */
  lapsed: number;
}>;

export async function readPromotionOpening(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; now: Date }>,
): Promise<PromotionOpening> {
  const { rows: lapsed } = await orders.read<{ lapsed: string }>(
    // Holds this buyer opened and let run out in the last ten minutes. Holding
    // a spot costs nothing, so without this a couple of wallets could keep
    // every spot off the market, or keep one rival's coin off it, for free.
    `SELECT count(*)::text AS lapsed
       FROM mission_control_promoted_coin
      WHERE buyer_address = $1 AND state = 'expired'
        AND updated_at > $2::timestamptz - interval '10 minutes'`,
    [request.buyer, request.now],
  );
  const { rows } = await orders.read<OrderRow & { holds_until: Date | null }>(
    `SELECT ${COLUMNS}, holds_until
       FROM mission_control_promoted_coin
      -- Every spot that is occupied, by the same reckoning as the offer read:
      -- a paid day counts until it ends, whatever its start says.
      WHERE (state = 'paid' AND ends_at > $1::timestamptz)
         OR (state = 'held' AND holds_until > $1::timestamptz)`,
    [request.now],
  );
  const ownHold = rows.find((row) => row.state === "held" && row.coin_key === request.coinKey && row.buyer_address === request.buyer);
  // A coin's spot frees when its last paid day ends; one that is only held has no end yet.
  const spots = new Map<string, number | null>();
  for (const row of rows) {
    const last = Math.max(row.ends_at?.getTime() ?? 0, spots.get(row.coin_key) ?? 0);
    spots.set(row.coin_key, last || null);
  }
  const ends = [...spots.values()].filter((end) => end !== null);
  return {
    lapsed: Number(lapsed[0]?.lapsed ?? 0),
    taken: spots.size,
    freeAtMs: ends.length === 0 ? null : Math.min(...ends),
    ownHold: ownHold ? promotionRecordOf(ownHold) : null,
    coinHeld: rows.some((row) => row.state === "held" && row.coin_key === request.coinKey && row !== ownHold),
    coinEndsAtMs: spots.get(request.coinKey) ?? null,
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

/**
 * Why this buyer cannot have a day for this coin, or null. A coin that already
 * holds a spot needs no free one: its next day starts when this one ends, which
 * is what the buyer has to have been shown (`shownEndMs`). Without that, a second
 * press that crosses the first payment's settling would sell a second day.
 */
export function openingRefusal(opening: PromotionOpening, spots: number, shownEndMs: number | null, now: Date): PromotionClaimRefusal | null {
  if (boostedSince(opening, shownEndMs)) return "changed";
  if (opening.coinHeld || !promotionRenewable(opening.coinEndsAtMs, now.getTime())) return "already_promoted";
  if (!holdsAvailable(opening)) return "no_spot";
  return opening.coinEndsAtMs === null && opening.taken >= spots ? "no_spot" : null;
}

/** Whether the coin's paid time ends at another moment than the buyer was shown. A boost that ran out since is no surprise: the new day starts at once. */
const boostedSince = ({ coinEndsAtMs }: PromotionOpening, shownEndMs: number | null) => coinEndsAtMs !== null && coinEndsAtMs !== shownEndMs;

/** Whether this buyer may open one more hold. */
export const holdsAvailable = (opening: PromotionOpening) =>
  opening.holds < PROMOTION_HOLDS_PER_BUYER && opening.lapsed < PROMOTION_LAPSED_HOLD_LIMIT;

/**
 * Holds one buyer may walk away from in ten minutes before they have to wait.
 * Three is generous for someone whose wallet keeps refusing and tight enough
 * that nobody can park on the spots, or on a rival's coin, without paying.
 */
const PROMOTION_LAPSED_HOLD_LIMIT = 3;

/**
 * What a settle request should do, from the order and the reservation alone.
 * Pulled out of the route because this is the whole of the decision, and it is
 * where getting it wrong costs a buyer 25 SUI:
 *
 * - `not_mine`: another account's order, or no reservation of ours for it.
 * - `done`: already a day, ended or pulled. Answer with the order as it is.
 * - `pay_out`: the chain has the payment. Write the day, even if the hold
 *   lapsed in the meantime — the money arrived, so the day is owed.
 * - `ask_chain`: the payment is still in flight and only a fullnode can say.
 * - `nothing_owed`: no payment will ever land on this order.
 */
export type SettleVerdict = "not_mine" | "done" | "pay_out" | "ask_chain" | "nothing_owed";

export function settleVerdict(
  order: Readonly<{ buyer: string; state: PromotionState }> | null,
  buyer: string,
  reservation: Readonly<{ intent: string; state: SponsorReservationState; outcome: SponsorExecutionOutcome | null }> | null,
): SettleVerdict {
  if (!order || order.buyer !== buyer) return "not_mine";
  if (order.state !== "held" && order.state !== "expired") return "done";
  if (!reservation || reservation.intent !== "promote") return "not_mine";
  const recorded = recordedPayment(reservation);
  if (recorded === "paid") return "pay_out";
  return recorded === "unknown" ? "ask_chain" : "nothing_owed";
}

/**
 * The lock every claim takes, so two buyers can never be sold the fifth of
 * four spots. A number of this table's own, written here rather than derived,
 * so it is the same in every process and every release. Advisory locks share
 * one space per database: nothing else in this database may use this number.
 */
const PROMOTION_CLAIM_LOCK = 4_681_221_903_765_344_297n;

type PromotionClaimRefusal = Extract<PromotionRefusal, "already_promoted" | "changed" | "no_spot">;

export type PromotionClaim =
  | Readonly<{ status: "held"; order: PromotionRecord; created: boolean }>
  /** This buyer's last hold on the coin lapsed with a payment that landed or still may: settle that one, sell nothing. */
  | Readonly<{ status: "owed" }>
  | Readonly<{ status: "refused"; reason: PromotionClaimRefusal; opening: PromotionOpening }>;

/**
 * Takes a spot for this coin, or says why not — the cap, the coin and the
 * buyer's own open holds all decided under one lock, with the hold written
 * before it is released. Checking the cap and then inserting in two
 * transactions would let two buyers past a last free spot and take 25 SUI for
 * a spot that does not exist.
 *
 * A buyer who already holds this coin gets that hold back, so asking twice
 * never opens a second order. A screen that shows another end gets `changed`.
 */
export async function claimPromotionSpot(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; amountMist: bigint; priceVersion: string; hours: number; spots: number; shownEndMs: number | null; now: Date }>,
): Promise<PromotionClaim> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [PROMOTION_CLAIM_LOCK.toString()]);
  await sweepPromotions(orders, request.now);
  const opening = await readPromotionOpening(orders, request);
  // `created` is read from inside the lock, never from a look taken before it:
  // two asks from one buyer can both see no hold, and only one of them makes
  // it. The other must not treat that shared hold as its own to give up.
  if (opening.ownHold && !boostedSince(opening, request.shownEndMs)) return { status: "held", order: opening.ownHold, created: false };
  // The buying route looked for such a payment before the lock, and that hold may have lapsed since.
  if (await lastOrderMayBePaid(orders, request)) return { status: "owed" };
  const reason = openingRefusal(opening, request.spots, request.shownEndMs, request.now);
  if (reason !== null) return { status: "refused", reason, opening };
  return { status: "held", order: await holdPromotion(orders, request), created: true };
}

/** For the order `readOwnLapsedOrder` answers with: a payment `recordedPayment` calls `paid`, or `unknown` while it can still show up. */
async function lastOrderMayBePaid(orders: PromotedOrders, request: Readonly<{ coinKey: string; buyer: string; now: Date }>): Promise<boolean> {
  const { rows } = await orders.read(
    `SELECT 1
       FROM (SELECT id FROM mission_control_promoted_coin
              WHERE coin_key = $1 AND buyer_address = $2 AND state = 'expired' AND refund_started_at IS NULL
              ORDER BY created_at DESC LIMIT 1) last
       JOIN presale_sponsor_reservations r ON r.id = last.id AND r.intent = 'promote'
      WHERE (r.state IN ('submitted', 'unconfirmed') AND r.expires_at > $3::timestamptz)
         OR (r.state = 'executed' AND r.effects_status = 'success')`,
    [request.coinKey, request.buyer, new Date(request.now.getTime() - PAYMENT_SETTLES_WITHIN_MS)],
  );
  return rows.length > 0;
}

/**
 * Writes the hold a payment is built against. The row exists before the
 * transaction is built, so the id the gas pool reserves is already the order's.
 */
export async function holdPromotion(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string; amountMist: bigint; priceVersion: string; hours: number; now: Date }>,
): Promise<PromotionRecord> {
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `INSERT INTO mission_control_promoted_coin
       (coin_key, buyer_address, amount_mist, price_version, hours, state, holds_until, created_at, updated_at)
     VALUES ($1, $2, $3::bigint, $4, $7::smallint, 'held', $5::timestamptz + ($6 || ' milliseconds')::interval, $5::timestamptz, $5::timestamptz)
     RETURNING ${COLUMNS}`,
    [request.coinKey, request.buyer, request.amountMist.toString(), request.priceVersion, request.now, String(PROMOTION_HOLD_MS), String(request.hours)],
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
 * It always moves the deadline, which is how a release knows bytes are out.
 */
export async function extendPromotionHold(orders: PromotedOrders, id: string, until: Date, now: Date): Promise<boolean> {
  const { rows } = await orders.write<{ id: string }>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET holds_until = GREATEST(holds_until + interval '1 millisecond', $2::timestamptz), updated_at = $3::timestamptz
      WHERE id = $1::uuid AND state = 'held'
      RETURNING id`,
    [id, until, now],
  );
  // Whether the hold was still there to extend. It may not be: a second ask
  // from the same buyer can fail and release the hold while the first is still
  // building its payment. The bytes are valid either way -- they pay the
  // treasury the order's own amount -- so the caller decides, and the buy path
  // treats it as a lost race rather than handing over bytes for a spot the
  // order no longer holds.
  return rows.length > 0;
}

/**
 * Gives up a hold whose payment could not be built, so the coin is free at once.
 * A hold that was extended stays: another ask of this buyer's built its payment,
 * and they may be signing it now.
 */
export async function releasePromotionHold(orders: PromotedOrders, id: string, now: Date): Promise<void> {
  await orders.write(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'expired', holds_until = NULL, updated_at = $2::timestamptz
      WHERE id = $1::uuid AND state = 'held' AND holds_until = created_at + ($3 || ' milliseconds')::interval`,
    [id, now, String(PROMOTION_HOLD_MS)],
  );
}

/**
 * Turns a hold into the day it paid for: the digest, the start and the end,
 * all from the server's own clock.
 *
 * An `expired` order settles too, on purpose. A payment can succeed on chain
 * and still not be reported for minutes — a closed tab, a lost network, a
 * late-confirming transaction — and the sweep may have let the hold lapse
 * meanwhile. The money arrived, so the day is owed whenever the buyer comes
 * back for it. A coin that holds a spot by then gets this day after the last one
 * paid for it.
 *
 * An order this very payment already settled comes back as `paid`: the buyer and
 * the job that settles unanswered payments may both get here.
 */
export async function settlePromotion(
  orders: PromotedOrders,
  request: Readonly<{ id: string; digest: string; spots: number; now: Date }>,
): Promise<SettleOutcome> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [PROMOTION_CLAIM_LOCK.toString()]);
  // Sweep first, under the lock. Only buying swept before, so a hold whose
  // window had passed was still labelled `held` here, and a `held` row settles
  // without the capacity check below -- three of those would have made three
  // more paid days on four spots. Sweeping relabels exactly the holds that
  // lapsed, which is what makes that check apply to them.
  await sweepPromotions(orders, request.now);
  return settled(orders, request, (await settleUpdate(orders, request)).rows);
}

/**
 * What the write means. Nothing written and the order still waiting is a full
 * board: money we hold with no day to show for it, which the operator list
 * flags. Anything else -- already a day, pulled, refunded, gone -- is unchanged.
 */
async function settled(
  orders: PromotedOrders,
  request: Readonly<{ id: string; digest: string; spots: number; now: Date }>,
  rows: readonly (OrderRow & { holds_until: Date | null })[],
): Promise<SettleOutcome> {
  const row = rows[0];
  if (row) return { status: "paid", order: promotionRecordOf(row) };
  const current = await readPromotion(orders, request.id);
  if (current?.state === "paid" && current.digest === request.digest) return { status: "paid", order: current };
  if (current?.state !== "expired" && current?.state !== "held") return { status: "unchanged" };
  const { rows: refunded } = await orders.read("SELECT 1 FROM mission_control_promoted_coin WHERE id = $1::uuid AND refund_started_at IS NOT NULL", [request.id]);
  return { status: refunded.length > 0 ? "unchanged" : "no_spot" };
}

function settleUpdate(
  orders: PromotedOrders,
  request: Readonly<{ id: string; digest: string; spots: number; now: Date }>,
) {
  return orders.write<OrderRow & { holds_until: Date | null }>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'paid', digest = $2, holds_until = NULL,
            started_at = next.starts_at,
            ends_at = next.starts_at + (hours || ' hours')::interval,
            updated_at = $3::timestamptz
       FROM (
         -- Now, or when the last day already paid for this coin ends.
         SELECT mine.coin_key AS key, GREATEST($3::timestamptz, max(paid.ends_at)) AS starts_at
           FROM mission_control_promoted_coin mine
           LEFT JOIN mission_control_promoted_coin paid ON paid.coin_key = mine.coin_key AND paid.state = 'paid'
          WHERE mine.id = $1::uuid
          GROUP BY mine.coin_key
       ) next
      WHERE id = $1::uuid AND state IN ('held', 'expired') AND refund_started_at IS NULL
        AND (
          state = 'held'
          -- A lapsed order is revived only into a spot that is free, because a
          -- fifth paid day would be a spot we have nowhere to show. Occupied
          -- means exactly what it means when a spot is claimed
          -- in readPromotionOpening: a paid day until it ends, and a hold
          -- somebody may still be paying for. Counting only paid days would
          -- let this order take a spot another buyer is in the middle of
          -- paying for, and then both would land.
          -- This coin's own days take no second spot.
          OR (SELECT count(DISTINCT live.coin_key) FROM mission_control_promoted_coin live
               WHERE live.coin_key <> next.key
                 AND ((live.state = 'paid' AND live.ends_at > $3::timestamptz)
                   OR (live.state = 'held' AND live.holds_until > $3::timestamptz))) < $4
        )
      RETURNING ${COLUMNS}, holds_until`,
    [request.id, request.digest, request.now, request.spots],
  );
}


/**
 * What settling did. `no_spot` is the one that owes somebody something: the
 * money arrived, the hold had lapsed, and every spot was taken by the time the
 * buyer came back.
 */
export type SettleOutcome =
  | Readonly<{ status: "paid"; order: PromotionRecord }>
  | Readonly<{ status: "no_spot" }>
  | Readonly<{ status: "unchanged" }>;

/** One order, for its buyer's own read and for settling. */
export async function readPromotion(orders: PromotedOrders, id: string): Promise<(PromotionRecord & Readonly<{ buyer: string }>) | null> {
  const { rows } = await orders.read<OrderRow>(
    `SELECT ${COLUMNS} FROM mission_control_promoted_coin WHERE id = $1::uuid`,
    [id],
  );
  const row = rows[0];
  return row ? { ...promotionRecordOf(row), buyer: row.buyer_address } : null;
}

/**
 * What to do about a lapsed order of this buyer's for the coin they are trying
 * to buy, given what its payment looks like. The whole of the decision, kept
 * here and pure because getting it wrong charges somebody twice:
 *
 * - `sell`: no payment will land on it. The sale goes ahead as a new order.
 * - `settle`: the money is here, or may still be. The day is revived on the
 *   order that paid, and nothing new is sold.
 * - `show`: it is already a day, ended or pulled -- there is nothing to buy
 *   and nothing to settle, so the buyer is shown the order they have.
 */
export function owedAction(verdict: SettleVerdict): "sell" | "settle" | "show" {
  switch (verdict) {
    case "pay_out":
    case "ask_chain":
      return "settle";
    case "done":
      return "show";
    // `not_mine` cannot happen for a row read by this buyer's own address, and
    // if it ever did, selling is the answer that charges nobody for a day
    // somebody else owns.
    default:
      return "sell";
  }
}

/**
 * This buyer's own lapsed order for this coin, the newest first.
 *
 * A hold lapses on a timer, while a payment lands when the chain lands it. A
 * buyer whose SUI arrived after their hold ran out -- a closed tab, a slow
 * wallet, a confirmation that took longer than two minutes -- comes back to a
 * coin that looks unsold, and selling them a second order would take 25 SUI
 * twice for one day. So the buy path looks for this first, and revives the day
 * they have already paid for instead of charging again.
 *
 * Only `expired` rows nobody refunded: a live hold of theirs is already returned by
 * `readPromotionOpening`, and a paid day refuses the sale by the coin being
 * taken.
 */
export async function readOwnLapsedOrder(
  orders: PromotedOrders,
  request: Readonly<{ coinKey: string; buyer: string }>,
): Promise<(PromotionRecord & Readonly<{ buyer: string }>) | null> {
  const { rows } = await orders.read<OrderRow>(
    `SELECT ${COLUMNS}
       FROM mission_control_promoted_coin
      WHERE coin_key = $1 AND buyer_address = $2 AND state = 'expired' AND refund_started_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1`,
    [request.coinKey, request.buyer],
  );
  const row = rows[0];
  return row ? { ...promotionRecordOf(row), buyer: row.buyer_address } : null;
}

/**
 * A buyer's own promotions, newest first, lapsed holds included. An expired
 * order is shown rather than hidden because it may be a payment nobody has
 * claimed yet: the buyer can ask to settle it, and the day is owed if the
 * chain has it. Hiding them is how a paid promotion would disappear.
 */
export async function readBuyerPromotions(db: ReadableDatabase, buyer: string): Promise<readonly PromotionRecord[]> {
  const { rows } = await db.read<OrderRow>(
    `SELECT ${COLUMNS} FROM mission_control_promoted_coin
      WHERE buyer_address = $1
      ORDER BY created_at DESC LIMIT 50`,
    [buyer],
  );
  return rows.map(promotionRecordOf);
}

/**
 * An operator taking a promotion down, with the reason the buyer is shown.
 * The coin leaves its spot at once, with any later day already paid for it; what
 * is owed back is settled by hand, because a refund is money leaving the
 * treasury and no route sends that. Under the claim's lock, so a day settling at
 * the same moment is taken down too; swept first, so a day that already ran keeps
 * its record.
 */
export async function pullPromotion(
  orders: PromotedOrders,
  request: Readonly<{ id: string; reason: string; now: Date }>,
): Promise<PromotionRecord | null> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [PROMOTION_CLAIM_LOCK.toString()]);
  await sweepPromotions(orders, request.now);
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET state = 'pulled', pulled_reason = $2, updated_at = $3::timestamptz,
            ends_at = GREATEST($3::timestamptz, started_at + interval '1 millisecond')
      WHERE state = 'paid'
        AND coin_key = (SELECT coin_key FROM mission_control_promoted_coin WHERE id = $1::uuid AND state = 'paid')
      RETURNING ${COLUMNS}`,
    [request.id, request.reason, request.now],
  );
  const row = rows.find(({ id }) => id === request.id);
  return row ? promotionRecordOf(row) : null;
}

/**
 * How long after its reservation's time a landed payment is still tried for a
 * free spot. A refund waits for that to be over, so the job that settles
 * payments, an older release's too, never meets an order that was closed.
 */
export const LANDED_SETTLES_WITHIN = "1 day";

/**
 * An operator closing a paid order that never got its day, to send its money
 * back by hand. Under the claim's lock, so it is either a day or refunded, never
 * both. It stays `expired`, so no payment revives it and its buyer can buy again,
 * and it stays on the operator's list until `recordPromotionRefund`. `updated_at`
 * is left alone: it is what a buyer's abandoned holds are counted by.
 * Null when nothing may be sent for it now.
 */
export async function startPromotionRefund(
  orders: PromotedOrders,
  request: Readonly<{ id: string; note: string; now: Date }>,
): Promise<PromotionRecord | null> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [PROMOTION_CLAIM_LOCK.toString()]);
  await sweepPromotions(orders, request.now);
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET refund_started_at = $3::timestamptz, refund_note = $2
      WHERE id = $1::uuid AND state = 'expired' AND refund_started_at IS NULL
        AND EXISTS (SELECT 1 FROM presale_sponsor_reservations r
                     WHERE r.id = $1::uuid AND r.intent = 'promote' AND r.state = 'executed' AND r.effects_status = 'success'
                       AND r.expires_at <= $3::timestamptz - interval '${LANDED_SETTLES_WITHIN}')
      RETURNING ${COLUMNS}`,
    [request.id, request.note, request.now],
  );
  return rows[0] ? promotionRecordOf(rows[0]) : null;
}

/** What is owed for an order closed for its refund, and the transaction recorded for it. Null when the order was never closed. */
export async function readPromotionRefund(orders: PromotedOrders, id: string): Promise<(RefundOwed & Readonly<{ recorded: string | null }>) | null> {
  const { rows } = await orders.read<{ buyer_address: string; amount_mist: string; created_at: Date; refund_digest: string | null }>(
    `SELECT buyer_address, amount_mist, created_at, refund_digest FROM mission_control_promoted_coin
      WHERE id = $1::uuid AND refund_started_at IS NOT NULL`,
    [id],
  );
  const row = rows[0];
  return row ? { buyer: row.buyer_address, coinType: SUI_COIN_TYPE, amount: BigInt(row.amount_mist), orderedAt: row.created_at, recorded: row.refund_digest } : null;
}

/**
 * The money of a closed order was sent, in this transaction, which `refundPayment`
 * found to have paid it. Saying so again changes nothing and answers the same, so a
 * lost answer can be asked for again, and another transaction corrects a wrong one.
 * One transaction pays back one order, of a boost or a coin name. Null when the order
 * was not closed, or this is another order's refund.
 */
export async function recordPromotionRefund(
  orders: PromotedOrders,
  request: Readonly<{ id: string; digest: string; now: Date }>,
): Promise<PromotionRecord | null> {
  // The same transaction recorded for two orders at once waits here.
  await orders.read("SELECT pg_advisory_xact_lock(hashtext('refund:' || $1))", [request.digest]);
  const { rows } = await orders.write<OrderRow>(
    "mission_control_promoted_coin",
    `UPDATE mission_control_promoted_coin
        SET refunded_at = CASE WHEN refund_digest = $2 THEN refunded_at ELSE $3::timestamptz END, refund_digest = $2
      WHERE id = $1::uuid AND refund_started_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM mission_control_promoted_coin other WHERE other.refund_digest = $2 AND other.id <> $1::uuid)
        AND NOT EXISTS (SELECT 1 FROM mission_control_coin_name name WHERE name.refund_digest = $2)
      RETURNING ${COLUMNS}`,
    [request.id, request.digest, request.now],
  );
  return rows[0] ? promotionRecordOf(rows[0]) : null;
}
