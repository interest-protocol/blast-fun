import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";

import { markPromotionRefunded, pullPromotion, readLivePromotions, type PromotedOrders } from "./orders.ts";

/**
 * The operator's view of paid promotions, and two remedies: taking a promotion
 * down with a reason the buyer is shown, and closing a paid order that never got
 * its day before its money is sent back.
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
const refundSchema = z.strictObject({ action: z.literal("refunded"), promotion_id: z.uuidv4(), note: text });
const actionSchema = z.union([refundSchema, pullSchema]);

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
    refunded_at: Date | null; refund_note: string | null;
  }>(
    // An order whose payment succeeded but never became a day is money we owe
    // somebody, and it does not age out of this list: a hundred newer orders
    // would otherwise bury the one row an operator has to act on. Those come
    // first, whatever their age, and the recent hundred follow. The rule lives
    // here once, as `owed`, and the answer below reports what it says rather
    // than working it out a second time.
    //
    // Written as one SELECT, not a CTE: a read through `autocommitReader`
    // accepts SELECT and SHOW only, and a query starting with WITH is refused
    // -- which the route would have turned into "promotions are unavailable".
    `SELECT o.id, o.coin_key, o.buyer_address, o.amount_mist, o.state, o.digest,
            o.started_at, o.ends_at, o.pulled_reason, o.refunded_at, o.refund_note,
            r.state AS payment_state, r.effects_status AS payment_status,
            ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND o.refunded_at IS NULL) IS TRUE) AS owed
       FROM mission_control_promoted_coin o
       LEFT JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'promote'
      WHERE ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND o.refunded_at IS NULL) IS TRUE)
         OR o.created_at >= (
              SELECT min(created_at) FROM (
                SELECT created_at FROM mission_control_promoted_coin ORDER BY created_at DESC LIMIT 100
              ) recent
            )
      -- IS TRUE, so an order with no payment row reads false rather than
      -- unknown: a NULL would sort ahead of the owed rows in this DESC order
      -- and bury exactly what this ordering exists to surface.
      ORDER BY ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'pulled') AND o.refunded_at IS NULL) IS TRUE) DESC,
               o.created_at DESC
      LIMIT 200`,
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
      /** The money arrived and the order is not a day: settle it or refund it. */
      owes_attention: row.owed,
      refunded_at: row.refunded_at?.toISOString() ?? null,
      refund_note: row.refund_note,
    })),
  }, { headers: HEADERS });
}

async function act(request: Request, pool: Pool): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return publicJson({ error: { code: "CONTENT_TYPE_INVALID", message: "Expected JSON." } }, { status: 415, headers: HEADERS });
  }
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid("Send a promotion id and a reason, or a refunded (promotion id and a note). Each text is 1 to 200 characters.");
  const now = new Date();
  const body = parsed.data;
  if ("action" in body) {
    const refunded = await withTransaction(pool, (transaction) => markPromotionRefunded(
      transaction.forModule("launchpad-promoted"), { id: body.promotion_id, note: body.note, now },
    ), { label: "admin.promotion_refunded" });
    if (!refunded) return invalid("Nothing is owed for that boost, so send no money: only a payment that landed and never got its day is refunded, once.");
    recordMetric("admin.promotion", { action: "refunded", operator: "admin-console", order: refunded.promotion_id, coin: refunded.coin_key, note: body.note });
    return publicJson({ refunded }, { headers: HEADERS });
  }
  const pulled = await withTransaction(pool, async (transaction) => {
    const orders: PromotedOrders = transaction.forModule("launchpad-promoted");
    return pullPromotion(orders, { id: body.promotion_id, reason: body.reason, now });
  }, { label: "admin.promotion_pull" });
  if (!pulled) return invalid("That promotion is not running, so there is nothing to take down.");
  return publicJson({ pulled }, { headers: HEADERS });
}

/** Private operator capability; the admin website keeps the bearer server-side. */
export function createAdminPromotionsRoute(pool: () => Pool) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool());
      if (request.method === "POST") return await act(request, pool());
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
