import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  COIN_NAME_HOLD_MS,
  COIN_NAME_HOLDS_PER_BUYER,
  COIN_NAME_LAPSED_PER_COIN,
  type CoinNameRecord,
  type CoinNameState,
} from "@blast/core/modules/social/contracts/coin-names.ts";
import type { SponsorExecutionOutcome } from "@blast/server/modules/sponsor/executions.ts";
import type { SponsorReservationState } from "@blast/server/modules/sponsor/reservations.ts";
import { recordedPayment } from "@blast/server/modules/social/promotions/orders.ts";
import type { RefundOwed } from "@blast/server/modules/social/promotions/refund-payment.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";

/**
 * The coin-name orders (`mission_control_coin_name`, migration 0220; 0233 says
 * which coin each is paid in). One row is one order, and its id is the gas
 * pool's reservation id. The shape and the
 * reasons are a promoted coin's (`promotions/orders.ts`); what differs is that
 * there is no cap on how many names exist: a coin can hold many (migration
 * 0227), and a live name opens one coin.
 */
export type CoinNameOrders = ModuleTransaction<"launchpad-coin-names">;

type OrderRow = Readonly<{
  id: string;
  name: string;
  coin_key: string;
  buyer_address: string;
  amount_units: string;
  currency: "SUI" | "USDC";
  price_version: string;
  days: number;
  state: CoinNameState;
  digest: string | null;
  started_at: Date | null;
  ends_at: Date | null;
  revoked_reason: string | null;
}>;

const COLUMNS = "id, name, coin_key, buyer_address, amount_units, currency, price_version, days, state, digest, started_at, ends_at, revoked_reason";

export function coinNameRecordOf(row: OrderRow): CoinNameRecord {
  return {
    order_id: row.id,
    coin_key: row.coin_key,
    name: row.name,
    state: row.state,
    price_units: row.amount_units,
    ...(row.currency === "SUI" && { currency: row.currency }),
    price_version: row.price_version,
    days: row.days,
    digest: row.digest,
    started_at_ms: row.started_at === null ? null : row.started_at.getTime(),
    ends_at_ms: row.ends_at === null ? null : row.ends_at.getTime(),
    revoked_reason: row.revoked_reason,
  };
}

/** True for a name on the admin website's banned list (0229), given the SQL of the name. */
const bannedSql = (name: string) => `EXISTS (SELECT 1 FROM mission_control_banned_coin_name ban WHERE ban.name = ${name})`;

/**
 * The sweep every claim, settle and grant runs under the lock. First, an order
 * whose payment the gas pool recorded as executed and successful becomes its
 * name, even if the buyer closed the tab before settling and the hold ran out,
 * as long as nobody else holds the name by now and it was not banned meanwhile
 * (a paid order that lost its name stays on the operator list, owed a refund).
 * Then a hold nobody paid becomes `expired` and a year that ran out becomes
 * `ended`, which frees the name.
 * `buyer`: whose payments settle first, so a buyer asking for a new order is
 * never charged again while an old payment of theirs waits for a later batch.
 */
export async function sweepCoinNames(orders: CoinNameOrders, now: Date, buyer: string | null = null): Promise<void> {
  const { rows: paid } = await orders.read<{ id: string; digest: string }>(
    `SELECT o.id, r.digest
       FROM mission_control_coin_name o
       JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'coin_name'
      WHERE o.state IN ('held', 'expired') AND o.refunded_at IS NULL
        AND (o.state = 'held' OR o.created_at > $1::timestamptz - interval '7 days')
        AND r.state = 'executed' AND r.effects_status = 'success' AND r.digest IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM mission_control_coin_name other
           WHERE other.id <> o.id AND other.state IN ('held', 'paid') AND other.name = o.name)
        AND NOT ${bannedSql("o.name")}
      ORDER BY ((o.buyer_address = $2::text) IS TRUE) DESC, o.created_at
      LIMIT 20`,
    [now, buyer],
  );
  // One at a time: two paid orders for one name both pass the check above, and
  // the second must see the first one's row before it tries.
  for (const row of paid) await markPaid(orders, { id: row.id, digest: row.digest, now });
  await lapseHolds(orders, now);
}

/** The sweep's second half on its own, under the lock, so an unpaid hold lapses on time when nobody buys anything. It gives no name to anyone. */
export async function lapseCoinNameHolds(orders: CoinNameOrders, now: Date): Promise<void> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  await lapseHolds(orders, now);
}

async function lapseHolds(orders: CoinNameOrders, now: Date): Promise<void> {
  // A paid hold the sweep did not reach keeps its name for the next one: lapsing it would free a name that was paid for.
  // One whose name was banned lapses, because it never becomes a name and its refund starts from there.
  await orders.write(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name o
        SET state = CASE WHEN o.state = 'held' THEN 'expired' ELSE 'ended' END,
            holds_until = NULL,
            updated_at = $1::timestamptz
      WHERE (o.state = 'held' AND o.holds_until <= $1::timestamptz AND (${bannedSql("o.name")} OR NOT EXISTS (
              SELECT 1 FROM presale_sponsor_reservations r
               WHERE r.id = o.id AND r.intent = 'coin_name' AND r.state = 'executed' AND r.effects_status = 'success')))
         OR (o.state = 'paid' AND o.ends_at <= $1::timestamptz)`,
    [now],
  );
}

/** Turns a held or lapsed order into its year, unless another live row has the name or it is banned. */
async function markPaid(orders: CoinNameOrders, request: Readonly<{ id: string; digest: string; now: Date }>): Promise<OrderRow | null> {
  const { rows } = await orders.write<OrderRow>(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name mine
        SET state = 'paid', digest = $2, holds_until = NULL, released = false,
            started_at = $3::timestamptz,
            ends_at = $3::timestamptz + (days || ' days')::interval,
            updated_at = $3::timestamptz
      WHERE id = $1::uuid AND state IN ('held', 'expired') AND refunded_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM mission_control_coin_name other
           WHERE other.id <> mine.id AND other.state IN ('held', 'paid') AND other.name = mine.name)
        AND NOT ${bannedSql("mine.name")}
      RETURNING ${COLUMNS}`,
    [request.id, request.digest, request.now],
  );
  return rows[0] ?? null;
}

/**
 * The live name a name or a coin key points at, filtered by the clock so a
 * lapsed year never shows. A coin with many names answers with its shortest,
 * then its oldest: every bought name starts with the ticker, so `x69` stands
 * for the coin before `x69army`, whichever was bought first.
 */
export async function readLiveCoinName(
  db: ReadableDatabase,
  key: Readonly<{ name: string } | { coinKey: string }>,
  now: Date,
): Promise<Readonly<{ name: string; coinKey: string; endsAtMs: number }> | null> {
  const [column, value] = "name" in key ? ["name", key.name] : ["coin_key", key.coinKey];
  const { rows } = await db.read<{ name: string; coin_key: string; ends_at: Date }>(
    `SELECT name, coin_key, ends_at
       FROM mission_control_coin_name
      WHERE ${column} = $1 AND state = 'paid' AND ends_at > $2::timestamptz
      ORDER BY length(name), started_at, id
      LIMIT 1`,
    [value, now],
  );
  const row = rows[0];
  return row ? { name: row.name, coinKey: row.coin_key, endsAtMs: row.ends_at.getTime() } : null;
}

/** The lock every claim and settle takes, so two buyers can never both pay for one name. Nothing else may use this number. */
const COIN_NAME_CLAIM_LOCK = 7_310_552_840_119_026_431n;

/** Holds one buyer may walk away from in ten minutes before they have to wait. */
const COIN_NAME_LAPSED_HOLD_LIMIT = 3;

export type CoinNameClaim =
  | Readonly<{ status: "held"; order: CoinNameRecord; created: boolean }>
  /** The buyer's own payment for this name already landed (the sweep just settled it): that year, no new hold. */
  | Readonly<{ status: "paid"; order: CoinNameRecord }>
  | Readonly<{ status: "refused"; reason: "name_taken" | "reserved" | "payment_pending" | "too_many_holds" | "coin_busy" }>;

/**
 * Takes a name for a coin, or says why not, under one lock with the hold
 * written before it is released. A buyer who already holds this exact name
 * for this coin gets that hold back, so asking twice never opens a second order;
 * one they opened in USDC, before names cost SUI, has to settle or lapse first.
 */
export async function claimCoinName(
  orders: CoinNameOrders,
  request: Readonly<{ name: string; coinKey: string; buyer: string; priceMist: bigint; priceVersion: string; days: number; now: Date }>,
): Promise<CoinNameClaim> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  // A lapsed hold of this buyer's whose payment is still on its way: a new order now could charge them twice.
  // Read before the sweep, so a payment that lands in between is settled by it and never missed by both.
  const { rows: pending } = await orders.read<{ id: string }>(
    `SELECT o.id
       FROM mission_control_coin_name o
       JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'coin_name'
      WHERE o.buyer_address = $1 AND o.refunded_at IS NULL AND NOT o.released
        AND (o.state = 'expired' OR (o.state = 'held' AND o.holds_until <= $2::timestamptz))
        AND r.state IN ('submitted', 'unconfirmed')
        AND r.expires_at > $3::timestamptz
      LIMIT 1`,
    [request.buyer, request.now, new Date(request.now.getTime() - PAYMENT_SETTLES_WITHIN_MS)],
  );
  if (pending.length > 0) return { status: "refused", reason: "payment_pending" };
  await sweepCoinNames(orders, request.now, request.buyer);
  if (await isBannedCoinName(orders, request.name)) return { status: "refused", reason: "reserved" };
  const { rows } = await orders.read<OrderRow>(
    `SELECT ${COLUMNS}
       FROM mission_control_coin_name
      WHERE state IN ('held', 'paid') AND (name = $1 OR (state = 'held' AND buyer_address = $2))`,
    [request.name, request.buyer],
  );
  const own = rows.find((row) => row.name === request.name && row.coin_key === request.coinKey && row.buyer_address === request.buyer);
  if (own?.state === "paid") return { status: "paid", order: coinNameRecordOf(own) };
  if (own?.currency === "USDC") return { status: "refused", reason: "payment_pending" };
  if (own) return { status: "held", order: coinNameRecordOf(own), created: false };
  if (rows.some((row) => row.name === request.name)) return { status: "refused", reason: "name_taken" };
  const holds = rows.filter((row) => row.state === "held" && row.buyer_address === request.buyer).length;
  const { rows: lapsed } = await orders.read<{ lapsed: string }>(
    `SELECT count(*)::text AS lapsed
       FROM mission_control_coin_name
      WHERE buyer_address = $1 AND state = 'expired' AND NOT released
        AND updated_at > $2::timestamptz - interval '10 minutes'`,
    [request.buyer, request.now],
  );
  if (holds >= COIN_NAME_HOLDS_PER_BUYER || Number(lapsed[0]?.lapsed ?? 0) >= COIN_NAME_LAPSED_HOLD_LIMIT) {
    return { status: "refused", reason: "too_many_holds" };
  }
  // Holds cost nothing, so one account could keep re-holding a rival coin's
  // names. Past a few walked-away holds on one coin in an hour, that buyer (and
  // only that buyer) waits; everyone else can still buy the coin's name.
  const { rows: coinLapsed } = await orders.read<{ lapsed: string }>(
    `SELECT count(*)::text AS lapsed
       FROM mission_control_coin_name
      WHERE coin_key = $1 AND buyer_address = $3 AND state = 'expired' AND NOT released
        AND updated_at > $2::timestamptz - interval '1 hour'`,
    [request.coinKey, request.now, request.buyer],
  );
  if (Number(coinLapsed[0]?.lapsed ?? 0) >= COIN_NAME_LAPSED_PER_COIN) return { status: "refused", reason: "coin_busy" };
  const { rows: written } = await orders.write<OrderRow>(
    "mission_control_coin_name",
    `INSERT INTO mission_control_coin_name
       (name, coin_key, buyer_address, amount_units, currency, price_version, days, state, holds_until, created_at, updated_at)
     VALUES ($1, $2, $3, $4::bigint, 'SUI', $5, $6::smallint, 'held', $7::timestamptz + ($8 || ' milliseconds')::interval, $7::timestamptz, $7::timestamptz)
     RETURNING ${COLUMNS}`,
    [request.name, request.coinKey, request.buyer, request.priceMist.toString(), request.priceVersion,
      String(request.days), request.now, String(COIN_NAME_HOLD_MS)],
  );
  const row = written[0];
  if (!row) throw new Error("Coin name hold wrote no row");
  return { status: "held", order: coinNameRecordOf(row), created: true };
}

/**
 * Stretches a hold to cover the window its payment can still execute in. False when the hold is gone or its name was banned: nobody is asked to pay for it.
 * It always moves the deadline, which is how a release knows bytes are out.
 */
export async function extendCoinNameHold(orders: CoinNameOrders, id: string, until: Date, now: Date): Promise<boolean> {
  // Waits for a ban that is being saved, so the payment is not handed out behind it.
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  const { rows } = await orders.write<{ id: string }>(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name mine
        SET holds_until = GREATEST(holds_until + interval '1 millisecond', $2::timestamptz), updated_at = $3::timestamptz
      WHERE id = $1::uuid AND state = 'held' AND NOT ${bannedSql("mine.name")}
      RETURNING id`,
    [id, until, now],
  );
  return rows.length > 0;
}

/**
 * Gives up a hold whose payment could not be built, so the name is free at once.
 * A hold that was extended stays: another ask of this buyer's built its payment,
 * and they may be signing it now.
 */
export async function releaseCoinNameHold(orders: CoinNameOrders, id: string, now: Date): Promise<void> {
  await orders.write(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name
        SET state = 'expired', released = true, holds_until = NULL, updated_at = $2::timestamptz
      WHERE id = $1::uuid AND state = 'held' AND holds_until = created_at + ($3 || ' milliseconds')::interval`,
    [id, now, String(COIN_NAME_HOLD_MS)],
  );
}

type RefundedCoinName = Readonly<{ order_id: string; name: string; coin_key: string }>;

/**
 * An operator closing a paid order which lost its name: `due` before the money is
 * sent back by hand, so it cannot become a name meanwhile, or not `due` when it was
 * sent already. Only an `expired` order whose payment the gas pool recorded as
 * successful qualifies; it stays `expired`, closed. One that is due stays on the owed
 * list until `recordCoinNameRefund`. `updated_at` is left alone: it is what a buyer's
 * abandoned holds are counted by. Null when the order is not owed, which includes one
 * whose name is free again: the sweep gives it that name instead.
 */
export async function closeCoinNameForRefund(
  orders: CoinNameOrders,
  request: Readonly<{ id: string; note: string; due: boolean; now: Date }>,
): Promise<RefundedCoinName | null> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  await sweepCoinNames(orders, request.now);
  const { rows } = await orders.write<RefundedCoinName>(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name o
        SET refunded_at = $3::timestamptz, refund_note = $2, refund_due = $4
       FROM presale_sponsor_reservations r
      WHERE o.id = $1::uuid AND o.state = 'expired' AND NOT o.released AND o.refunded_at IS NULL
        AND r.id = o.id AND r.intent = 'coin_name' AND r.state = 'executed' AND r.effects_status = 'success'
      RETURNING o.id AS order_id, o.name, o.coin_key`,
    [request.id, request.note, request.now, request.due],
  );
  return rows[0] ?? null;
}

/** What is owed for a closed order, and the transaction recorded for it. Null when the order was never closed. */
export async function readCoinNameRefund(orders: CoinNameOrders, id: string): Promise<(RefundOwed & Readonly<{ recorded: string | null }>) | null> {
  const { rows } = await orders.read<{ buyer_address: string; amount_units: string; currency: OrderRow["currency"]; created_at: Date; refund_digest: string | null }>(
    `SELECT buyer_address, amount_units, currency, created_at, refund_digest FROM mission_control_coin_name
      WHERE id = $1::uuid AND refunded_at IS NOT NULL`,
    [id],
  );
  const row = rows[0];
  return row ? {
    buyer: row.buyer_address, coinType: row.currency === "SUI" ? SUI_COIN_TYPE : USDC_COIN_TYPE,
    amount: BigInt(row.amount_units), orderedAt: row.created_at, recorded: row.refund_digest,
  } : null;
}

/**
 * The money of a closed order was sent, in this transaction, which `refundPayment`
 * found to have paid it. Saying so again changes nothing and answers the same, so a
 * lost answer can be asked for again, and another transaction corrects a wrong one.
 * One transaction pays back one order, of a name or a boost. Null when the order was
 * not closed, or this is another order's refund.
 */
export async function recordCoinNameRefund(
  orders: CoinNameOrders,
  request: Readonly<{ id: string; digest: string }>,
): Promise<RefundedCoinName | null> {
  // The same transaction recorded for two orders at once waits here, a boost's too (`recordPromotionRefund`).
  await orders.read("SELECT pg_advisory_xact_lock(hashtext('refund:' || $1))", [request.digest]);
  const { rows } = await orders.write<RefundedCoinName>(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name o
        SET refund_due = false, refund_digest = $2
      WHERE o.id = $1::uuid AND o.refunded_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM mission_control_coin_name other WHERE other.refund_digest = $2 AND other.id <> o.id)
        AND NOT EXISTS (SELECT 1 FROM mission_control_promoted_coin boost WHERE boost.refund_digest = $2)
      RETURNING o.id AS order_id, o.name, o.coin_key`,
    [request.id, request.digest],
  );
  return rows[0] ?? null;
}

export type CoinNameSettle =
  | Readonly<{ status: "paid"; order: CoinNameRecord }>
  /** Paid, but somebody else took the name after the hold lapsed, or it was banned: owed a refund, on the operator list. */
  | Readonly<{ status: "taken" }>
  | Readonly<{ status: "unchanged" }>;

/**
 * Turns a hold into the year it paid for. An `expired` order settles too: the
 * money arrived, so the name is owed whenever the buyer comes back, unless the
 * name has been sold or banned since. That is checked first, under the lock,
 * because a unique-index failure would abort the transaction.
 */
export async function settleCoinName(
  orders: CoinNameOrders,
  request: Readonly<{ id: string; digest: string; now: Date }>,
): Promise<CoinNameSettle> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  await sweepCoinNames(orders, request.now);
  const { rows: blocking } = await orders.read<{ taken: string }>(
    `SELECT count(*)::text AS taken
       FROM mission_control_coin_name other, mission_control_coin_name mine
      WHERE mine.id = $1::uuid AND other.id <> mine.id
        AND other.state IN ('held', 'paid') AND other.name = mine.name`,
    [request.id],
  );
  const current = await readCoinNameOrder(orders, request.id);
  // The sweep above may already have settled this very payment.
  if (current?.state === "paid" && current.digest === request.digest) return { status: "paid", order: current };
  if (current === null || (current.state !== "held" && current.state !== "expired")) return { status: "unchanged" };
  // An order an operator refunded is closed: never a name, never owed again.
  const { rows: closed } = await orders.read<{ refunded: boolean }>(
    "SELECT refunded_at IS NOT NULL AS refunded FROM mission_control_coin_name WHERE id = $1::uuid",
    [request.id],
  );
  if (closed[0]?.refunded) return { status: "unchanged" };
  if (Number(blocking[0]?.taken ?? 0) > 0 || await isBannedCoinName(orders, current.name)) return { status: "taken" };
  const row = await markPaid(orders, request);
  return row ? { status: "paid", order: coinNameRecordOf(row) } : { status: "unchanged" };
}

/** One order, for its buyer's own read and for settling. */
export async function readCoinNameOrder(
  db: ReadableDatabase,
  id: string,
): Promise<(CoinNameRecord & Readonly<{ buyer: string }>) | null> {
  const { rows } = await db.read<OrderRow>(`SELECT ${COLUMNS} FROM mission_control_coin_name WHERE id = $1::uuid`, [id]);
  const row = rows[0];
  return row ? { ...coinNameRecordOf(row), buyer: row.buyer_address } : null;
}

/**
 * This buyer's lapsed orders with a payment that landed or may have, any name and
 * any coin, however old, whether or not a sweep has relabelled them yet. A payment
 * can land after its hold ran out; the buy path settles such an order, or waits for
 * one still confirming, instead of charging a second time.
 */
export async function readOwnLapsedCoinNames(
  db: ReadableDatabase,
  request: Readonly<{ buyer: string; now: Date }>,
): Promise<readonly (CoinNameRecord & Readonly<{ buyer: string }>)[]> {
  const { rows } = await db.read<OrderRow>(
    `SELECT ${COLUMNS}
       FROM mission_control_coin_name o
      WHERE buyer_address = $1 AND NOT released AND refunded_at IS NULL
        AND (state = 'expired' OR (state = 'held' AND holds_until <= $2::timestamptz))
        AND EXISTS (SELECT 1 FROM presale_sponsor_reservations r
                     WHERE r.id = o.id AND r.intent = 'coin_name'
                       AND (r.state IN ('submitted', 'unconfirmed') OR (r.state = 'executed' AND r.effects_status = 'success')))
      ORDER BY created_at DESC
      LIMIT 5`,
    [request.buyer, request.now],
  );
  return rows.map((row) => ({ ...coinNameRecordOf(row), buyer: row.buyer_address }));
}

/** A buyer's own orders, newest first, lapsed holds included so an unclaimed payment never disappears. */
export async function readBuyerCoinNames(db: ReadableDatabase, buyer: string): Promise<readonly CoinNameRecord[]> {
  const { rows } = await db.read<OrderRow>(
    `SELECT ${COLUMNS} FROM mission_control_coin_name
      WHERE buyer_address = $1
      ORDER BY created_at DESC LIMIT 50`,
    [buyer],
  );
  return rows.map(coinNameRecordOf);
}

/**
 * What a settle request should do, from the order and the reservation alone
 * (the same decision as `promotions/orders.ts#settleVerdict`, for this intent).
 */
export type CoinNameVerdict = "not_mine" | "done" | "pay_out" | "ask_chain" | "nothing_owed";

export function coinNameVerdict(
  order: Readonly<{ buyer: string; state: CoinNameState }> | null,
  buyer: string,
  reservation: Readonly<{ intent: string; state: SponsorReservationState; outcome: SponsorExecutionOutcome | null }> | null,
): CoinNameVerdict {
  if (!order || order.buyer !== buyer) return "not_mine";
  if (order.state !== "held" && order.state !== "expired") return "done";
  if (!reservation || reservation.intent !== "coin_name") return "not_mine";
  const recorded = recordedPayment(reservation);
  if (recorded === "paid") return "pay_out";
  return recorded === "unknown" ? "ask_chain" : "nothing_owed";
}

/**
 * An operator revoking a name, with the reason the buyer is shown (Jose: Blast
 * can remove any name at any time when it breaks the rules). The name stops
 * resolving at once and is free to buy again.
 */
export async function revokeCoinName(
  orders: CoinNameOrders,
  request: Readonly<{ id: string; reason: string; now: Date }>,
): Promise<CoinNameRecord | null> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  const { rows } = await orders.write<OrderRow>(
    "mission_control_coin_name",
    `UPDATE mission_control_coin_name
        SET state = 'revoked', revoked_reason = $2, updated_at = $3::timestamptz,
            ends_at = GREATEST($3::timestamptz, started_at + interval '1 millisecond')
      WHERE id = $1::uuid AND state = 'paid'
      RETURNING ${COLUMNS}`,
    [request.id, request.reason, request.now],
  );
  const row = rows[0];
  return row ? coinNameRecordOf(row) : null;
}

export type CoinNameGrant =
  | Readonly<{ status: "granted"; order: CoinNameRecord }>
  | Readonly<{ status: "refused"; reason: "name_taken" | "name_banned" }>;

/**
 * An operator granting a name without payment (Jose 2026-12-18, from the admin
 * website). It skips the price and the ticker rule, since the operator decides,
 * but not the one-coin-per-name rule or the banned list, checked under the same
 * lock a sale takes.
 * The row is live at once and lasts `days`.
 */
export async function assignCoinName(
  orders: CoinNameOrders,
  request: Readonly<{ name: string; coinKey: string; owner: string; days: number; assignedBy: string; now: Date }>,
): Promise<CoinNameGrant> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  await sweepCoinNames(orders, request.now);
  const { rows } = await orders.read<{ id: string }>(
    "SELECT id FROM mission_control_coin_name WHERE state IN ('held', 'paid') AND name = $1",
    [request.name],
  );
  if (rows.length > 0) return { status: "refused", reason: "name_taken" };
  if (await isBannedCoinName(orders, request.name)) return { status: "refused", reason: "name_banned" };
  const { rows: written } = await orders.write<OrderRow>(
    "mission_control_coin_name",
    `INSERT INTO mission_control_coin_name
       (name, coin_key, buyer_address, amount_units, currency, price_version, days, state, assigned_by,
        started_at, ends_at, created_at, updated_at)
     VALUES ($1, $2, $3, 0, 'SUI', 'assigned', $4::smallint, 'paid', $5,
        $6::timestamptz, $6::timestamptz + ($4 || ' days')::interval, $6::timestamptz, $6::timestamptz)
     RETURNING ${COLUMNS}`,
    [request.name, request.coinKey, request.owner, String(request.days), request.assignedBy, request.now],
  );
  const row = written[0];
  if (!row) throw new Error("Coin name grant wrote no row");
  return { status: "granted", order: coinNameRecordOf(row) };
}

async function isBannedCoinName(db: ReadableDatabase, name: string): Promise<boolean> {
  const { rows } = await db.read<{ banned: boolean }>(`SELECT ${bannedSql("$1::text")} AS banned`, [name]);
  return rows[0]?.banned === true;
}

/**
 * Puts a name on the banned list (Jose 2026-12-22): nobody can buy it and no
 * operator can grant it. A name in use is refused, because banning it alone
 * would leave it working: it has to be revoked first, or in the same
 * transaction. A payment already on its way for it never becomes the name; it
 * shows on the operator list, owed a refund.
 */
export async function banCoinName(
  orders: CoinNameOrders,
  request: Readonly<{ name: string; reason: string; now: Date }>,
): Promise<"banned" | "already_banned" | "in_use"> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  const { rows: live } = await orders.read(
    "SELECT 1 FROM mission_control_coin_name WHERE state = 'paid' AND name = $1 AND ends_at > $2::timestamptz",
    [request.name, request.now],
  );
  if (live.length > 0) return "in_use";
  const { rows } = await orders.write(
    "mission_control_banned_coin_name",
    `INSERT INTO mission_control_banned_coin_name (name, reason, banned_at) VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (name) DO NOTHING RETURNING name`,
    [request.name, request.reason, request.now],
  );
  return rows.length > 0 ? "banned" : "already_banned";
}

/**
 * Takes a name off the banned list. False when it was not on it. Under the claim
 * lock, so the next claim settles a payment the ban held back before it sells the name.
 */
export async function unbanCoinName(orders: CoinNameOrders, name: string): Promise<boolean> {
  await orders.read("SELECT pg_advisory_xact_lock($1::bigint)", [COIN_NAME_CLAIM_LOCK.toString()]);
  const { rows } = await orders.write(
    "mission_control_banned_coin_name",
    "DELETE FROM mission_control_banned_coin_name WHERE name = $1 RETURNING name",
    [name],
  );
  return rows.length > 0;
}

export type BannedCoinName = Readonly<{ name: string; reason: string; bannedAt: Date }>;

export async function readBannedCoinNames(db: ReadableDatabase, limit: number): Promise<readonly BannedCoinName[]> {
  const { rows } = await db.read<{ name: string; reason: string; banned_at: Date }>(
    "SELECT name, reason, banned_at FROM mission_control_banned_coin_name ORDER BY banned_at DESC, name LIMIT $1",
    [limit],
  );
  return rows.map((row) => ({ name: row.name, reason: row.reason, bannedAt: row.banned_at }));
}
