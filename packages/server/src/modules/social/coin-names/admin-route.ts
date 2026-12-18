import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { COIN_NAME_DEFAULT_DAYS, coinNameSchema } from "@blast/core/modules/social/contracts/coin-names.ts";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { coinNameCoin } from "./coin.ts";
import { assignCoinName, markCoinNameRefunded, revokeCoinName, type CoinNameOrders } from "./orders.ts";

/**
 * The operator's view of coin names, and the remedies Jose kept for Blast
 * (2026-12-18): revoke any name at any time, for any reason or none, with no
 * refund (the reason is an internal note); grant a name without payment; and
 * close a paid order that lost its name once it has been refunded by hand. Stopping sales
 * is configuration (`BLAST_COIN_NAMES_PAUSED=1`). No route moves money out of
 * the treasury.
 */
const HEADERS = { "Cache-Control": "no-store" };
const COIN_KEY = /^0x[0-9a-f]{64}$|^0x[0-9a-f]{1,64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/;
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("revoke"),
    order_id: z.uuidv4(),
    reason: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("refunded"),
    order_id: z.uuidv4(),
    /** How it was refunded: "returned 50 USDC, tx 8vk…". */
    note: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("assign"),
    name: coinNameSchema.refine((name) => !name.startsWith("0x")),
    /** The coin's coin type, or a presale's id; stored under the key its page reads. */
    coin_key: z.string().max(512).regex(COIN_KEY),
    owner: z.string().regex(/^0x[0-9a-fA-F]{1,64}$/),
    days: z.number().int().min(1).max(3660).default(COIN_NAME_DEFAULT_DAYS),
    /** Who granted it and why, kept on the row: "0xabc… · partner launch". */
    note: z.string().trim().min(1).max(200),
  }),
]);

function invalid(message: string) {
  return publicJson({ error: { code: "ADMIN_REQUEST_INVALID", message } }, { status: 400, headers: HEADERS });
}

async function list(pool: Pool): Promise<Response> {
  const reader = autocommitReader(pool, "launchpad-coin-names", { label: "admin.coin_names" });
  // Recent orders with what the gas pool recorded for each payment. A payment
  // that succeeded on an order that is not a name is money we owe attention:
  // those come first, whatever their age.
  const { rows } = await reader.read<{
    id: string; name: string; coin_key: string; buyer_address: string; amount_units: string;
    state: string; digest: string | null; started_at: Date | null; ends_at: Date | null; revoked_reason: string | null;
    assigned_by: string | null; payment_status: string | null; owed: boolean; refunded_at: Date | null; refund_note: string | null;
  }>(
    `SELECT o.id, o.name, o.coin_key, o.buyer_address, o.amount_units, o.state, o.digest,
            o.started_at, o.ends_at, o.revoked_reason, o.assigned_by, r.effects_status AS payment_status,
            o.refunded_at, o.refund_note,
            ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'revoked') AND o.refunded_at IS NULL) IS TRUE) AS owed
       FROM mission_control_coin_name o
       LEFT JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'coin_name'
      ORDER BY ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'revoked') AND o.refunded_at IS NULL) IS TRUE) DESC,
               o.created_at DESC
      LIMIT 200`,
  );
  return publicJson({
    orders: rows.map((row) => ({
      order_id: row.id,
      name: row.name,
      coin_key: row.coin_key,
      buyer: row.buyer_address,
      price_units: row.amount_units,
      state: row.state,
      digest: row.digest,
      started_at: row.started_at?.toISOString() ?? null,
      ends_at: row.ends_at?.toISOString() ?? null,
      revoked_reason: row.revoked_reason,
      assigned_by: row.assigned_by,
      payment_status: row.payment_status,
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
  if (!parsed.success) {
    return invalid("Send a revoke (order id and a note), a refunded (order id and a note) or an assign (name, coin, owner wallet and a note).");
  }
  const body = parsed.data;
  const now = new Date();
  if (body.action === "revoke") {
    const revoked = await withTransaction(pool, async (transaction) => {
      const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
      return revokeCoinName(orders, { id: body.order_id, reason: body.reason, now });
    }, { label: "admin.coin_name_revoke" });
    if (!revoked) return invalid("That name is not live, so there is nothing to revoke.");
    recordMetric("admin.coin_name", { action: "revoke", operator: "admin-console", order: revoked.order_id, name: revoked.name, coin: revoked.coin_key, reason: body.reason });
    return publicJson({ revoked }, { headers: HEADERS });
  }
  if (body.action === "refunded") {
    const refunded = await withTransaction(pool, async (transaction) => {
      const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
      return markCoinNameRefunded(orders, { id: body.order_id, note: body.note, now });
    }, { label: "admin.coin_name_refunded" });
    if (!refunded) return invalid("That order isn't owed a refund: only a successful payment that didn't get its name is.");
    recordMetric("admin.coin_name", { action: "refunded", operator: "admin-console", order: refunded.order_id, name: refunded.name, coin: refunded.coin_key, note: body.note });
    return publicJson({ refunded }, { headers: HEADERS });
  }
  // Stored under the key the coin page reads, so the page shows the name and cannot sell a second one.
  const coin = await coinNameCoin(body.coin_key, now.getTime());
  if (coin === null) return invalid("Blast doesn't know that coin. Paste its coin type, or a presale's ID.");
  const grant = await withTransaction(pool, async (transaction) => {
    const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
    return assignCoinName(orders, {
      name: body.name, coinKey: coin.key, owner: normalizeSuiAddress(body.owner),
      days: body.days, assignedBy: body.note, now,
    });
  }, { label: "admin.coin_name_assign" });
  if (grant.status === "refused") {
    return publicJson({ error: {
      code: grant.reason === "name_taken" ? "COIN_NAME_TAKEN" : "COIN_ALREADY_NAMED",
      message: grant.reason === "name_taken" ? "Another coin has that name. Remove it first." : "This coin already has a name. Remove it first.",
    } }, { status: 409, headers: HEADERS });
  }
  recordMetric("admin.coin_name", { action: "assign", operator: "admin-console", order: grant.order.order_id, name: grant.order.name, coin: grant.order.coin_key, days: body.days, note: body.note });
  return publicJson({ assigned: grant.order }, { headers: HEADERS });
}

/** Private operator capability; the admin website keeps the bearer server-side. */
export function createAdminCoinNamesRoute(pool: () => Pool) {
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
        { error: { code: "ADMIN_UNAVAILABLE", message: "Coin names are unavailable. Refresh to read them again." } },
        { status: 503, headers: HEADERS },
      );
    }
  };
}
