import type { Pool } from "pg";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { autocommitRead, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { settleCoinName } from "@blast/server/modules/social/coin-names/orders.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";

import { chainPayment } from "./chain-payment.ts";
import { settlePromotion } from "./orders.ts";

/** The rest waits for the next pass; one pass never holds more than this many node calls. */
const PAYMENTS_PER_PASS = 10;

type Unanswered = Readonly<{ id: string; intent: "promote" | "coin_name"; digest: string; expiresAt: Date }>;

/**
 * Payments for a boost or a coin name that were sent, whose time ran out and whose answer nobody has: the tab closed,
 * or the node was slow. Read from the two order tables, which are small, by the reservation's primary key. Newest
 * first, so a payment no node can answer for never holds up a new one; after two weeks no node has it any more.
 */
async function readUnanswered(pool: Pool, now: Date): Promise<readonly Unanswered[]> {
  const { rows } = await autocommitRead<{ id: string; intent: Unanswered["intent"]; digest: string; expires_at: Date }>(
    pool,
    "launchpad-promoted",
    `SELECT r.id::text AS id, r.intent, r.digest, r.expires_at
       FROM (SELECT id FROM mission_control_promoted_coin WHERE state IN ('held', 'expired')
             UNION ALL
             SELECT id FROM mission_control_coin_name WHERE state IN ('held', 'expired')) o
       JOIN presale_sponsor_reservations r ON r.id = o.id
      WHERE r.intent IN ('promote', 'coin_name') AND r.state IN ('submitted', 'unconfirmed')
        AND r.expires_at <= $1::timestamptz AND r.expires_at > $1::timestamptz - interval '14 days'
      ORDER BY r.expires_at DESC
      LIMIT ${PAYMENTS_PER_PASS}`,
    [now],
    { label: "social.sale_payment_unanswered" },
  );
  return rows.map((row) => ({ id: row.id, intent: row.intent, digest: row.digest, expiresAt: row.expires_at }));
}

/**
 * One pass, every minute on each API server: asks Sui about each unanswered payment and writes what it says, so the
 * buyer gets the boost or the name they paid for without coming back, and is never charged for it a second time.
 * Every write is guarded by the row's state, so two servers settling one payment change it once.
 */
export async function settleUnansweredPayments(
  { pool = databaseFor("write"), now = new Date(), ask = chainPayment, spots = configuredSpots }: Readonly<{
    pool?: Pool; now?: Date; ask?: typeof chainPayment; spots?: () => number;
  }> = {},
): Promise<void> {
  const store = new PostgresSponsorExecutions(pool);
  for (const payment of await readUnanswered(pool, now)) {
    const outcome = await ask({ signal: AbortSignal.timeout(5_000), store, reservation: payment });
    if (outcome === "paid") await giveWhatWasPaidFor(pool, payment, { now, spots });
    observeMetric("social.sale_payment", { operation: "unanswered_sweep", intent: payment.intent, outcome });
  }
}

/** A server that no longer sells boosts still owes the days it sold. */
const configuredSpots = () => runtimeConfig().promotions?.spots ?? PROMOTION_SPOTS.length;

async function giveWhatWasPaidFor(pool: Pool, { id, intent, digest }: Unanswered, { now, spots }: Readonly<{ now: Date; spots: () => number }>): Promise<void> {
  await withTransaction(pool, async (transaction) => {
    if (intent === "coin_name") return settleCoinName(transaction.forModule("launchpad-coin-names"), { id, digest, now });
    return settlePromotion(transaction.forModule("launchpad-promoted"), { id, digest, spots: spots(), now });
  }, { label: "social.sale_payment_settle" });
}
