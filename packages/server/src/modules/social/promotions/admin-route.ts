import type { Pool } from "pg";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import type { PromotionRecord } from "@blast/core/modules/social/contracts/promotions.ts";

import {
  pullPromotion,
  readLivePromotions,
  readPromotionRefund,
  renotePromotionRefund,
  startPromotionRefund,
  type PromotedOrders,
} from "./orders.ts";
import { recordRefundPayment, refundPayment, reopenRefund } from "./refund-payment.ts";

/**
 * The operator's view of paid promotions, and two remedies: taking a promotion
 * down with a reason the buyer is shown, and refunding a paid order that never got
 * its day: `refund` closes it, then the operator sends the money, then
 * `refund_sent` names the transaction, which has to have paid the buyer on Sui.
 * Until then the order stays on top of the list, so a lost answer or an operator
 * who stops halfway never hides money owed.
 *
 * Stopping sales is configuration, not a route (`BLAST_PROMOTIONS_PAUSED=1`):
 * nothing more can be bought, while the days already paid for run on, because
 * the money arrived. This route stops one of those.
 *
 * What is owed back after a pull is sent by hand. No route moves money out of
 * the treasury, and a refund signed by a key this process holds is not a thing
 * we are building to stop abuse of a 25 SUI product.
 */
const HEADERS = { "Cache-Control": "no-store" };
const text = z.string().trim().min(1).max(200);
const pullSchema = z.strictObject({ promotion_id: z.uuidv4(), reason: text });
/** `note` is for operators: who sends the refund and why. The buyer never sees it. */
const refundSchema = z.strictObject({ action: z.literal("refund"), promotion_id: z.uuidv4(), note: text, replaces: z.uuidv4().optional() });
const digest = z.string().refine(isValidTransactionDigest);
const refundSentSchema = z.strictObject({ action: z.literal("refund_sent"), promotion_id: z.uuidv4(), digest, replaces: z.uuidv4().optional() });
const actionSchema = z.union([refundSchema, refundSentSchema, pullSchema]);

function invalid(message: string) {
  return publicJson({ error: { code: "ADMIN_REQUEST_INVALID", message } }, { status: 400, headers: HEADERS });
}

async function list(pool: Pool): Promise<Response> {
  const reader = autocommitReader(pool, "launchpad-promoted", { label: "admin.promotions" });
  const now = new Date();
  // Every recent order, lapsed holds included, with what the gas pool recorded
  // for its payment beside it. That pairing is the whole point of this list:
  // an order that lapsed while its payment succeeded is money we owe a day or
  // a refund for, and nothing else would show it. The order's id is the
  // reservation's id, which is what makes the join exact.
  const { rows } = await reader.read<{
    id: string; coin_key: string; buyer_address: string; amount_mist: string;
    state: string; digest: string | null; started_at: Date | null; ends_at: Date | null; pulled_reason: string | null;
    payment_state: string | null; payment_status: string | null; owed: boolean;
    refund_started_at: Date | null; refund_note: string | null; refunded_at: Date | null; refund_digest: string | null; refund_record: string | null;
  }>(
    // An order whose payment succeeded but never became a day is money we owe
    // somebody, and it does not age out of this list: a hundred newer orders
    // would otherwise bury the one row an operator has to act on. Those come
    // first, all of them and whatever their age (each one is a boost somebody paid
    // for, so there are few), and the recent hundred follow. The rule lives
    // here once, as `owed`, and the answer below reports what it says rather
    // than working it out a second time.
    //
    // Written as one SELECT, not a CTE: a read through `autocommitReader`
    // accepts SELECT and SHOW only, and a query starting with WITH is refused
    // -- which the route would have turned into "promotions are unavailable".
    `SELECT o.id, o.coin_key, o.buyer_address, o.amount_mist, o.state, o.digest,
            o.started_at, o.ends_at, o.pulled_reason,
            o.refund_started_at, o.refund_note, f.recorded_at AS refunded_at, f.digest AS refund_digest, f.record_id AS refund_record,
            r.state AS payment_state, r.effects_status AS payment_status,
            ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND f.digest IS NULL) IS TRUE) AS owed
       FROM mission_control_promoted_coin o
       LEFT JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'promote'
       LEFT JOIN mission_control_order_refund f ON f.order_id = o.id
      WHERE ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND f.digest IS NULL) IS TRUE)
         OR o.created_at >= (
              SELECT min(created_at) FROM (
                SELECT created_at FROM mission_control_promoted_coin ORDER BY created_at DESC LIMIT 100
              ) recent
            )
      -- IS TRUE, so an order with no payment row reads false rather than
      -- unknown: a NULL would sort ahead of the owed rows in this DESC order
      -- and bury exactly what this ordering exists to surface.
      ORDER BY ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND f.digest IS NULL) IS TRUE) DESC,
               o.created_at DESC`,
  );
  return publicJson({
    live: await readLivePromotions(reader, now),
    orders: rows.map((row) => ({
      promotion_id: row.id,
      coin_key: row.coin_key,
      buyer: row.buyer_address,
      price_mist: row.amount_mist,
      state: row.state,
      digest: row.digest,
      started_at: row.started_at?.toISOString() ?? null,
      ends_at: row.ends_at?.toISOString() ?? null,
      pulled_reason: row.pulled_reason,
      payment_state: row.payment_state,
      payment_status: row.payment_status,
      /** The money arrived, the order is not a day, and nobody took on its refund. Never true once closed, so no page that knows only this field asks for a second one. */
      owes_attention: row.owed && row.refund_started_at === null,
      /** Closed, and the money is not known to be sent. */
      refund_due: row.owed && row.refund_started_at !== null,
      /** Closed for a refund, by whom `refund_note` says; `refunded_at` is when the money was recorded as sent. */
      refund_started_at: row.refund_started_at?.toISOString() ?? null,
      refund_note: row.refund_note,
      refunded_at: row.refund_digest === null ? null : row.refunded_at?.toISOString() ?? null,
      refund_digest: row.refund_digest,
      /** What a correction names in `replaces`. */
      refund_record: row.refund_record,
    })),
  }, { headers: HEADERS });
}

const refundMetric = (action: string, order: PromotionRecord, detail: Readonly<Record<string, string>>) =>
  recordMetric("admin.promotion", { action, operator: "admin-console", order: order.promotion_id, coin: order.coin_key, ...detail });

async function startRefund(pool: Pool, body: z.output<typeof refundSchema>, now: Date): Promise<Response> {
  if (body.replaces) return reopen(pool, { ...body, replaces: body.replaces }, now);
  const refund = await withTransaction(pool, (transaction) => startPromotionRefund(
    transaction.forModule("launchpad-promoted"), { id: body.promotion_id, note: body.note, now },
  ), { label: "admin.promotion_refund" });
  if (!refund) return invalid("Nothing changed, so send no money. Read the list: the boost may have its day, its refund may have been started before, or it is less than a day old and may still get a spot.");
  refundMetric(body.action, refund, { note: body.note });
  return publicJson({ refund }, { headers: HEADERS });
}

/** One operator takes on sending the money of an order whose recorded transaction wasn't its own. */
async function reopen(pool: Pool, { promotion_id: id, note, replaces }: z.output<typeof refundSchema> & { replaces: string }, now: Date): Promise<Response> {
  const opened = await withTransaction(pool, async (transaction) => {
    const record = await reopenRefund(transaction, { id, replaces, now });
    return typeof record === "string" ? { record, order: await renotePromotionRefund(transaction.forModule("launchpad-promoted"), id, note) } : record;
  }, { label: "admin.promotion_refund" });
  if ("code" in opened) return publicJson({ error: { code: opened.code, message: opened.message } }, { status: opened.status, headers: HEADERS });
  refundMetric("refund", opened.order, { note, replaces });
  return publicJson({ refund: { ...opened.order, refund_record: opened.record } }, { headers: HEADERS });
}

/** Records the transaction that sent the money, once Sui says that it did. */
async function recordRefund(pool: Pool, { action, promotion_id: id, digest, replaces }: z.output<typeof refundSentSchema>, now: Date, paid: typeof refundPayment): Promise<Response> {
  const sent = await recordRefundPayment(pool, { id, digest, replaces, now }, (transaction) => readPromotionRefund(transaction.forModule("launchpad-promoted"), id), paid);
  if (!sent) return invalid("Nothing changed. That refund was never started: start it first, and send no money before.");
  if ("problem" in sent) return publicJson({ error: { code: sent.problem.code, message: sent.problem.message } }, { status: sent.problem.status, headers: HEADERS });
  refundMetric(action, sent.owed.order, { digest, ...(replaces && { replaces }) });
  return publicJson({ refund_sent: sent.owed.order }, { headers: HEADERS });
}

async function act(request: Request, pool: Pool, paid: typeof refundPayment): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return publicJson({ error: { code: "CONTENT_TYPE_INVALID", message: "Expected JSON." } }, { status: 415, headers: HEADERS });
  }
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid("Send a promotion id and a reason, a refund (promotion id and a note, with the refund_record it replaces when its transaction was another order's), or a refund_sent (promotion id and the digest, with the refund_record it replaces to correct a mistake). Each text is 1 to 200 characters.");
  const now = new Date();
  const body = parsed.data;
  if ("action" in body) return body.action === "refund" ? startRefund(pool, body, now) : recordRefund(pool, body, now, paid);
  const pulled = await withTransaction(pool, async (transaction) => {
    const orders: PromotedOrders = transaction.forModule("launchpad-promoted");
    return pullPromotion(orders, { id: body.promotion_id, reason: body.reason, now });
  }, { label: "admin.promotion_pull" });
  if (!pulled) return invalid("That promotion is not running, so there is nothing to take down.");
  return publicJson({ pulled }, { headers: HEADERS });
}

/** Private operator capability; the admin website keeps the bearer server-side. */
export function createAdminPromotionsRoute(pool: () => Pool, paid: typeof refundPayment = refundPayment) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool());
      if (request.method === "POST") return await act(request, pool(), paid);
      return publicJson(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." } },
        { status: 405, headers: { ...HEADERS, Allow: "GET, POST" } },
      );
    } catch {
      return publicJson(
        { error: { code: "ADMIN_UNAVAILABLE", message: "Promotions are unavailable. Refresh to read them again." } },
        { status: 503, headers: HEADERS },
      );
    }
  };
}
