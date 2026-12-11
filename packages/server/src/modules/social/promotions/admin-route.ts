import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";

import { pullPromotion, readLivePromotions, type PromotedOrders } from "./orders.ts";

/**
 * The operator's view of paid promotions, and the one remedy the product
 * needs: taking a promotion down with a reason the buyer is shown.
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
const pullSchema = z.strictObject({
  promotion_id: z.uuidv4(),
  reason: z.string().trim().min(1).max(200),
});

function invalid(message: string) {
  return publicJson({ error: { code: "ADMIN_REQUEST_INVALID", message } }, { status: 400, headers: HEADERS });
}

async function list(pool: Pool): Promise<Response> {
  const reader = autocommitReader(pool, "launchpad-promoted", { label: "admin.promotions" });
  const now = new Date();
  const { rows } = await reader.read<{
    id: string; coin_key: string; buyer_address: string; amount_mist: string;
    state: string; digest: string | null; started_at: Date | null; ends_at: Date | null; pulled_reason: string | null;
  }>(
    `SELECT id, coin_key, buyer_address, amount_mist, state, digest, started_at, ends_at, pulled_reason
       FROM mission_control_promoted_coin
      WHERE state <> 'expired'
      ORDER BY created_at DESC LIMIT 100`,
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
    })),
  }, { headers: HEADERS });
}

async function pull(request: Request, pool: Pool): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return publicJson({ error: { code: "CONTENT_TYPE_INVALID", message: "Expected JSON." } }, { status: 415, headers: HEADERS });
  }
  const parsed = pullSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid("Send a promotion id and a reason of 1 to 200 characters.");
  const now = new Date();
  const pulled = await withTransaction(pool, async (transaction) => {
    const orders: PromotedOrders = transaction.forModule("launchpad-promoted");
    return pullPromotion(orders, { id: parsed.data.promotion_id, reason: parsed.data.reason, now });
  }, { label: "admin.promotion_pull" });
  if (!pulled) return invalid("That promotion is not running, so there is nothing to take down.");
  return publicJson({ pulled }, { headers: HEADERS });
}

/** Private operator capability; the admin website keeps the bearer server-side. */
export function createAdminPromotionsRoute(pool: () => Pool) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool());
      if (request.method === "POST") return await pull(request, pool());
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
