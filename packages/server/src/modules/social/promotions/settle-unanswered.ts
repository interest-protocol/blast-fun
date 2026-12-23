import type { Pool } from "pg";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { autocommitRead, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { lapseCoinNameHolds, settleCoinName } from "@blast/server/modules/social/coin-names/orders.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";

import { chainPayment } from "./chain-payment.ts";
import { settlePromotion, sweepPromotions } from "./orders.ts";

/** The rest waits for the next pass; one pass never holds more than this many node calls. */
const PAYMENTS_PER_PASS = 10;

/** `landed`: the payment is known to be on Sui, and only what it paid for is missing. */
type Unsettled = Readonly<{ id: string; intent: "promote" | "coin_name"; digest: string; expiresAt: Date; landed: boolean }>;

/**
 * Orders for a boost or a coin name whose payment was sent and whose time ran out, still waiting for what they paid
 * for: nobody has Sui's answer (the tab closed, the node was slow), or it landed within the last day and the order
 * was never written. After that day a landed one is the operator's, who may refund it.
 *
 * Read from the two order tables, which are small, by the reservation's primary key. In random order, so payments no
 * node can answer for never keep the rest waiting, and the servers rarely ask about the same one.
 */
async function readUnsettled(pool: Pool, now: Date): Promise<readonly Unsettled[]> {
  const { rows } = await autocommitRead<{ id: string; intent: Unsettled["intent"]; digest: string; expires_at: Date; landed: boolean }>(
    pool,
    "launchpad-promoted",
    `SELECT r.id::text AS id, r.intent, r.digest, r.expires_at, r.state = 'executed' AS landed
       FROM (SELECT id FROM mission_control_promoted_coin WHERE state IN ('held', 'expired')
             UNION ALL
             SELECT id FROM mission_control_coin_name WHERE state IN ('held', 'expired') AND refunded_at IS NULL) o
       JOIN presale_sponsor_reservations r ON r.id = o.id
      WHERE r.intent IN ('promote', 'coin_name') AND r.expires_at <= $1::timestamptz
        AND (r.state IN ('submitted', 'unconfirmed')
          OR (r.state = 'executed' AND r.effects_status = 'success' AND r.completed_at > $1::timestamptz - interval '1 day'))
      ORDER BY random()
      LIMIT ${PAYMENTS_PER_PASS}`,
    [now],
    { label: "social.sale_payment_unanswered" },
  );
  return rows.map((row) => ({ id: row.id, intent: row.intent, digest: row.digest, expiresAt: row.expires_at, landed: row.landed }));
}

/**
 * One pass, every minute on each API server: asks Sui about each unanswered payment and writes what it says, so the
 * buyer gets the boost or the name they paid for without coming back, and is never charged for it a second time.
 * Every write is guarded by the row's state, so two servers settling one payment change it once.
 */
export async function settleUnansweredPayments(
  { pool = databaseFor("write"), clock = () => new Date(), ask = chainPayment, spots = configuredSpots }: Readonly<{
    pool?: Pool; clock?: () => Date; ask?: typeof chainPayment; spots?: () => number;
  }> = {},
): Promise<void> {
  const store = new PostgresSponsorExecutions(pool);
  for (const payment of await readUnsettled(pool, clock())) {
    const answer = payment.landed ? "paid" : await ask({ signal: AbortSignal.timeout(5_000), store, reservation: payment });
    // The node calls take time, so each write reads the clock again: a day starts when it is given.
    const outcome = answer === "unknown" ? answer : await write(pool, payment, { answer, now: clock(), spots });
    observeMetric("social.sale_payment", { operation: "unanswered_sweep", intent: payment.intent, outcome });
  }
}

/** A server that no longer sells boosts still owes the days it sold. */
const configuredSpots = () => runtimeConfig().promotions?.spots ?? PROMOTION_SPOTS.length;

/** Gives what a payment bought, or frees what an unpaid order still held. */
function write(
  pool: Pool,
  { id, intent, digest }: Unsettled,
  { answer, now, spots }: Readonly<{ answer: "paid" | "unpaid"; now: Date; spots: () => number }>,
): Promise<string> {
  return withTransaction(pool, async (transaction) => {
    if (intent === "coin_name") {
      const names = transaction.forModule("launchpad-coin-names");
      if (answer === "paid") return (await settleCoinName(names, { id, digest, now })).status;
      await lapseCoinNameHolds(names, now);
      return answer;
    }
    const boosts = transaction.forModule("launchpad-promoted");
    if (answer === "paid") return (await settlePromotion(boosts, { id, digest, spots: spots(), now })).status;
    await sweepPromotions(boosts, now);
    return answer;
  }, { label: "social.sale_payment_settle" });
}
