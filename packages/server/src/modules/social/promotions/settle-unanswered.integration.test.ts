import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { COIN_NAME_HOLD_MS } from "@blast/core/modules/social/contracts/coin-names.ts";
import { PROMOTION_HOLD_MS } from "@blast/core/modules/social/contracts/promotions.ts";
import { claimCoinName, readCoinNameOrder } from "@blast/server/modules/social/coin-names/orders.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

import { chainPayment } from "./chain-payment.ts";
import { claimPromotionSpot, readPromotion } from "./orders.ts";
import { settleUnansweredPayments } from "./settle-unanswered.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const BUYER = `0x${"a1".repeat(32)}`;
const BOOSTED = `0x${"c3".repeat(32)}`;
const UNSENT = `0x${"d5".repeat(32)}`;
const DAY_MS = 86_400_000;

/** The digests a Sui node has; every other one is missing. */
type Node = Readonly<{ has: readonly string[]; atMs: number; epochsOver?: boolean }>;

test("a sent payment is settled within minutes without its buyer, so a node that dropped it later never sells twice", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const pool = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "settle-unanswered-test");
  const bought = new Date("2026-12-23T12:00:00.000Z");
  const asked: string[] = [];
  /** One pass of the job at `now`, against a node whose own time is `atMs`. */
  const pass = (now: Date, node: Node) => settleUnansweredPayments({
    pool, clock: () => now, spots: () => 4,
    ask: (request) => chainPayment(request, async (digest) => {
      asked.push(digest);
      return node.has.includes(digest) ? { digest, status: "success", gasUsed: 1n } : { missingAtMs: node.atMs };
    }, async () => node.epochsOver ?? false),
  });
  const boost = (coinKey: string, now: Date) => withTransaction(pool, (transaction) => claimPromotionSpot(transaction.forModule("launchpad-promoted"), {
    coinKey, buyer: BUYER, amountMist: 1_000_000_000n, priceVersion: "test", hours: 24, spots: 4, shownEndMs: null, now,
  }));
  const name = (now: Date) => withTransaction(pool, (transaction) => claimCoinName(transaction.forModule("launchpad-coin-names"), {
    name: "x69", coinKey: BOOSTED, buyer: BUYER, priceMist: 1_000_000n, priceVersion: "test", days: 365, now,
  }));
  /** The payment as execute leaves it when Sui's answer never came. */
  const sent = (id: string, intent: "promote" | "coin_name", digest: string) => pool.query(
    `INSERT INTO presale_sponsor_reservations
       (id, privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest)
     VALUES ($1::uuid, 'did:privy:settle-unanswered', $2, NULL, $3, 1000, $5, $5, 'unconfirmed', '\\x00'::bytea, $4)`,
    [id, BUYER, intent, digest, new Date(bought.getTime() + 60_000)],
  );
  const boostState = (id: string) => withTransaction(pool, async (transaction) => (await readPromotion(transaction.forModule("launchpad-promoted"), id))?.state);
  const nameState = (id: string) => withTransaction(pool, async (transaction) => (await readCoinNameOrder(transaction.forModule("launchpad-coin-names"), id))?.state);
  const reservation = async (id: string) => (await pool.query("SELECT state FROM presale_sponsor_reservations WHERE id = $1::uuid", [id])).rows[0].state;
  try {
    const [paid, unsent, named] = [await boost(BOOSTED, bought), await boost(UNSENT, bought), await name(bought)];
    assert.ok(paid.status === "held" && unsent.status === "held" && named.status === "held");
    const digests = { paid: "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3", unsent: "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL", named: "3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu" };
    await sent(paid.order.promotion_id, "promote", digests.paid);
    await sent(unsent.order.promotion_id, "promote", digests.unsent);
    await sent(named.order.order_id, "coin_name", digests.named);

    await pass(bought, { has: [], atMs: bought.getTime() });
    assert.equal(asked.length, 0, "the buyer may still be signing");

    const soon = new Date(bought.getTime() + Math.max(PROMOTION_HOLD_MS, COIN_NAME_HOLD_MS) + 120_000);
    await pass(soon, { has: [], atMs: soon.getTime() });
    assert.equal(await boostState(unsent.order.promotion_id), "expired", "a hold lapses on time with nobody buying");
    assert.equal(await nameState(named.order.order_id), "expired");
    assert.equal(await reservation(unsent.order.promotion_id), "unconfirmed", "but its payment may still land");

    asked.length = 0;
    // The boost's payment is known to be on Sui, but the server stopped before it wrote the day.
    await new PostgresSponsorExecutions(pool).settle(paid.order.promotion_id, { status: "success", gasUsed: 1n }, soon);
    await pass(soon, { has: [digests.named], atMs: soon.getTime() });
    assert.ok(!asked.includes(digests.paid), "Sui already answered for it");
    assert.equal(await boostState(paid.order.promotion_id), "paid", "the boost runs and the buyer never came back");
    assert.equal(await nameState(named.order.order_id), "paid");
    assert.equal(await reservation(named.order.order_id), "executed");

    const over = new Date(bought.getTime() + 60_000 + PAYMENT_SETTLES_WITHIN_MS + 60_000);
    await pass(over, { has: [], atMs: over.getTime() });
    assert.equal(await reservation(unsent.order.promotion_id), "unconfirmed", "its signed bytes can still run");
    const dead = new Date(bought.getTime() + 2 * DAY_MS);
    await pass(dead, { has: [], atMs: dead.getTime(), epochsOver: true });
    assert.equal(await reservation(unsent.order.promotion_id), "expired", "it never reached Sui");
    const again = await boost(UNSENT, dead);
    assert.ok(again.status === "held" && again.created, "so the buyer can buy it again");

    asked.length = 0;
    await pass(new Date(bought.getTime() + 13 * DAY_MS), { has: [], atMs: bought.getTime() + 13 * DAY_MS });
    assert.deepEqual(asked, [], "every payment has its answer, whatever a node has dropped since");
    assert.equal((await name(new Date(bought.getTime() + 13 * DAY_MS))).status, "paid", "the name is the buyer's, not for sale to them again");
  } finally {
    await pool.end();
    await database.drop();
  }
});
