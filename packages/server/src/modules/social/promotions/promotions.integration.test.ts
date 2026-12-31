import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { createAdminPromotionsRoute } from "@blast/server/modules/social/promotions/admin-route.ts";
import { PROMOTION_DEFAULT_PRICE_MIST, PROMOTION_HOLD_MS } from "@blast/core/modules/social/contracts/promotions.ts";

import type { RefundOwed, RefundPayment } from "./refund-payment.ts";
import { settleUnansweredPayments } from "./settle-unanswered.ts";
import {
  claimPromotionSpot,
  extendPromotionHold,
  holdPromotion,
  holdsAvailable,
  startPromotionRefund,
  pullPromotion,
  readBuyerPromotions,
  readLivePromotions,
  readOwnLapsedOrder,
  readPromotion,
  readPromotionOffer,
  readPromotionOpening,
  releasePromotionHold,
  settlePromotion,
  sweepPromotions,
  type PromotedOrders,
} from "./orders.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const BUYER = `0x${"a1".repeat(32)}`;
const OTHER = `0x${"b2".repeat(32)}`;
const CURVE = `0x${"c3".repeat(32)}`;
const COIN_TYPE = `0x${"d4".repeat(32)}::meme::MEME`;
const DIGEST = "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3";
const SECOND_DIGEST = "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL";
const THIRD_DIGEST = "3gmPJnd5q8cBeVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu";
const FOURTH_DIGEST = "9wTvGk6yq2fRnVJdKsXbhPmLcZaQe4EjUu3gmPJnd5q8";
const FIFTH_DIGEST = "5kQmXbhPmLcZaQe4EjUu3gmPJnd5q8cBeVnPCrjvbnTZ";
const SIXTH_DIGEST = "7bVnPCrjvbnTZWFmHg9ZkkPxnhzd6EjUu3gmPJnd5q8c";
const SEVENTH_DIGEST = "2CrjvbnTZWFmHg9ZkkPxnhzd6EjUu3gmPJnd5q8cBeVn";

/**
 * The promoted-coin orders over a disposable database, as `blast_web`: the
 * grants the migration gives the runtime role, the index that stops two buyers
 * paying for one coin at once, the unique digest that stops one payment buying two,
 * and what the clock settles.
 */
test("promoted coins: one spot per coin, one spot per payment, and the clock ends the day", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "promotions-test");
  const run = <Result>(operation: (orders: PromotedOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-promoted")), { label: "promotions-test" });
  const price = { amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 24 };
  try {
    const bought = new Date("2026-12-11T12:00:00.000Z");
    const held = await run((orders) => holdPromotion(orders, { coinKey: CURVE, buyer: BUYER, ...price, now: bought }));
    assert.equal(held.state, "held");
    assert.equal(held.price_mist, PROMOTION_DEFAULT_PRICE_MIST.toString());
    assert.equal(held.digest, null);
    assert.equal(held.started_at_ms, null);

    // Nobody else can buy the same coin while that hold is open.
    await assert.rejects(
      run((orders) => holdPromotion(orders, { coinKey: CURVE, buyer: OTHER, ...price, now: bought })),
      /mission_control_promoted_coin_hold/,
    );
    const opening = await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: BUYER, now: bought }));
    assert.equal(opening.taken, 1);
    assert.equal(opening.holds, 1);
    assert.equal(opening.coinHeld, false, "the buyer's own hold is theirs to finish, not a refusal");
    assert.equal(opening.ownHold?.promotion_id, held.promotion_id);
    const forOther = await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: OTHER, now: bought }));
    assert.equal(forOther.coinHeld, true);
    assert.equal(forOther.ownHold, null);

    // The payment lands: the day starts and runs 24 hours.
    const settled = await run((orders) => settlePromotion(orders, { id: held.promotion_id, digest: DIGEST, spots: 4, now: bought }));
    assert.equal(settled.status, "paid");
    const paid = settled.status === "paid" ? settled.order : null;
    assert.equal(paid?.digest, DIGEST);
    assert.equal(paid?.started_at_ms, bought.getTime());
    // 24 hours because that is what the order was sold, not what a setting says now.
    assert.equal(paid?.hours, 24);
    assert.equal(paid?.ends_at_ms, bought.getTime() + 24 * 3_600_000);
    // Settling again changes nothing: only a hold or a lapsed hold becomes a day.
    assert.equal((await run((orders) => settlePromotion(orders, { id: held.promotion_id, digest: DIGEST, spots: 4, now: bought }))).status, "paid", "settling one payment twice gives one day");

    const live = await run((orders) => readLivePromotions(orders, new Date(bought.getTime() + 3_600_000)));
    assert.deepEqual(live, [{ coinKey: CURVE, startedAtMs: bought.getTime(), endsAtMs: bought.getTime() + 24 * 3_600_000 }]);
    assert.deepEqual(await run((orders) => readLivePromotions(orders, new Date(bought.getTime() + 25 * 3_600_000))), [],
      "a day that ran out is not live, even before the sweep relabels it");

    // One payment can never buy a second spot.
    const second = await run((orders) => holdPromotion(orders, { coinKey: COIN_TYPE, buyer: BUYER, ...price, now: bought }));
    await assert.rejects(
      run((orders) => settlePromotion(orders, { id: second.promotion_id, digest: DIGEST, spots: 4, now: bought })),
      /mission_control_promoted_coin_digest_key/,
    );
    // A coin type is a key like any other.
    const graduated = await run((orders) => settlePromotion(orders, { id: second.promotion_id, digest: SECOND_DIGEST, spots: 4, now: bought }));
    assert.equal(graduated.status === "paid" && graduated.order.coin_key, COIN_TYPE);

    // An operator takes one down, with the reason the buyer is shown.
    const pulled = await run((orders) => pullPromotion(orders, { id: second.promotion_id, reason: "paid for a coin that broke the content policy", now: bought }));
    assert.equal(pulled?.state, "pulled");
    assert.equal(pulled?.pulled_reason, "paid for a coin that broke the content policy");
    assert.ok(pulled!.ends_at_ms! > pulled!.started_at_ms!, "a pulled day always ends after it started");
    assert.equal(await run((orders) => pullPromotion(orders, { id: second.promotion_id, reason: "again", now: bought })), null);
    // The coin is on sale again the moment it is pulled.
    assert.equal((await run((orders) => readPromotionOpening(orders, { coinKey: COIN_TYPE, buyer: OTHER, now: bought }))).coinEndsAtMs, null);

    // A hold nobody pays for expires and frees the coin; a day that ran out ends.
    const abandoned = await run((orders) => holdPromotion(orders, { coinKey: `0x${"e5".repeat(32)}`, buyer: OTHER, ...price, now: bought }));
    const later = new Date(bought.getTime() + PROMOTION_HOLD_MS + 25 * 3_600_000);
    await run((orders) => sweepPromotions(orders, later));
    assert.equal((await run((orders) => readPromotion(orders, abandoned.promotion_id)))?.state, "expired");
    assert.equal((await run((orders) => readPromotion(orders, held.promotion_id)))?.state, "ended");

    // A buyer's own list is their own orders and nobody else's, lapsed holds
    // included: a lapsed order may be a payment waiting to be claimed, so
    // hiding it is how a paid promotion would disappear.
    const mine = await readBuyerPromotions(autocommitReader(web, "launchpad-promoted"), BUYER);
    assert.deepEqual(mine.map(({ coin_key, state }) => [coin_key, state]), [[COIN_TYPE, "pulled"], [CURVE, "ended"]]);
    const theirs = await readBuyerPromotions(autocommitReader(web, "launchpad-promoted"), OTHER);
    assert.deepEqual(theirs.map(({ state }) => state), ["expired"], "the other buyer sees only their own lapsed hold");

    // A hold stretches to cover the window its payment can still execute in.
    const stretched = await run((orders) => holdPromotion(orders, { coinKey: `0x${"f6".repeat(32)}`, buyer: BUYER, ...price, now: bought }));
    const reach = new Date(bought.getTime() + PROMOTION_HOLD_MS + 600_000);
    await run((orders) => extendPromotionHold(orders, stretched.promotion_id, reach, bought));
    await run((orders) => sweepPromotions(orders, new Date(bought.getTime() + PROMOTION_HOLD_MS + 1_000)));
    // Another ask that failed cannot give up a hold whose payment is already out.
    await run((orders) => releasePromotionHold(orders, stretched.promotion_id, bought));
    assert.equal((await run((orders) => readPromotion(orders, stretched.promotion_id)))?.state, "held",
      "a payment that can still execute is never swept away");
    assert.equal((await run((orders) => settlePromotion(orders, { id: stretched.promotion_id, digest: THIRD_DIGEST, spots: 4, now: bought }))).status, "paid");

    // A payment that arrives after its hold lapsed still buys the day it paid
    // for: the money is on chain, so the only question left is when the buyer
    // comes back for it.
    const late = await run((orders) => holdPromotion(orders, { coinKey: `0x${"c4".repeat(32)}`, buyer: BUYER, ...price, now: bought }));
    await run((orders) => sweepPromotions(orders, new Date(bought.getTime() + PROMOTION_HOLD_MS + 1_000)));
    assert.equal((await run((orders) => readPromotion(orders, late.promotion_id)))?.state, "expired");
    const revived = await run((orders) => settlePromotion(orders, {
      id: late.promotion_id, digest: FOURTH_DIGEST, spots: 4, now: new Date(bought.getTime() + 600_000),
    }));
    assert.equal(revived.status, "paid", "a payment is never lost to a lapsed hold");
    assert.equal((await run((orders) => readBuyerPromotions(orders, BUYER))).some((row) => row.promotion_id === late.promotion_id), true,
      "and the buyer can see it");

    // A buyer who keeps walking away from holds has to wait.
    const squatter = `0x${"5a".repeat(32)}`;
    for (const index of [0, 1, 2]) {
      const held = await run((orders) => holdPromotion(orders, { coinKey: `0x${String(index + 70).repeat(32).slice(0, 64)}`, buyer: squatter, ...price, now: bought }));
      await run((orders) => releasePromotionHold(orders, held.promotion_id, bought));
    }
    const squatterOpening = await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: squatter, now: bought }));
    assert.equal(squatterOpening.lapsed, 3);
    assert.equal(holdsAvailable(squatterOpening), false, "three abandoned holds in ten minutes is enough");

    // A hold the server gives up frees the coin at once.
    const released = await run((orders) => holdPromotion(orders, { coinKey: CURVE, buyer: BUYER, ...price, now: later }));
    await run((orders) => releasePromotionHold(orders, released.promotion_id, later));
    assert.equal((await run((orders) => readPromotion(orders, released.promotion_id)))?.state, "expired");

    // Six buyers asking at once for the last spots: the cap holds, and nobody
    // is charged for a spot that does not exist.
    const claims = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      run((orders) => claimPromotionSpot(orders, {
        coinKey: `0x${String(index + 10).repeat(32).slice(0, 64)}`,
        buyer: `0x${String(index + 20).repeat(32).slice(0, 64)}`,
        ...price, spots: 4, shownEndMs: null, now: later,
      }))));
    assert.equal(claims.filter(({ status }) => status === "held").length, 4, "four spots, four holds");
    assert.deepEqual(
      claims.filter((claim) => claim.status === "refused").map((claim) => claim.status === "refused" && claim.reason),
      ["no_spot", "no_spot"],
    );
    assert.equal((await run((orders) => readPromotionOffer(orders, later))).taken, 4);
    // Every one of those claims made its own hold, and a repeat ask for the
    // same coin makes none: the route gives up a hold only when this request
    // is the one that opened it.
    assert.equal(claims.filter((claim) => claim.status === "held" && claim.created).length, 4);
    const again = await run((orders) => claimPromotionSpot(orders, {
      coinKey: `0x${"10".repeat(32)}`, buyer: `0x${"20".repeat(32)}`, ...price, spots: 4, shownEndMs: null, now: later,
    }));
    assert.equal(again.status === "held" && again.created, false, "the buyer's own hold is not a new one");

    // Four spots are taken now — by holds those six buyers opened, which is
    // exactly what stops a fifth claim. A payment for a lapsed order cannot
    // squeeze past them either: a hold is a spot somebody may still be paying
    // for, so reviving into it would let two payments land on one spot. It is
    // refused visibly instead, to be settled when a spot frees, or refunded.
    const crowded = await run((orders) => holdPromotion(orders, { coinKey: `0x${"a7".repeat(32)}`, buyer: OTHER, ...price, now: later }));
    await run((orders) => releasePromotionHold(orders, crowded.promotion_id, later));
    const refused = await run((orders) => settlePromotion(orders, {
      id: crowded.promotion_id, digest: FIFTH_DIGEST, spots: 4, now: later,
    }));
    assert.equal(refused.status, "no_spot", "four spots means four paid days, however late a payment lands");
    assert.equal((await run((orders) => readPromotion(orders, crowded.promotion_id)))?.state, "expired");

    // A day lasts as long as the order says, not as long as a setting says
    // today: this one was sold an hour and gets an hour.
    const short = await run((orders) => holdPromotion(orders, {
      coinKey: `0x${"b8".repeat(32)}`, buyer: OTHER, amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 1, now: later,
    }));
    const hourly = await run((orders) => settlePromotion(orders, { id: short.promotion_id, digest: SIXTH_DIGEST, spots: 8, now: later }));
    assert.equal(hourly.status === "paid" && hourly.order.ends_at_ms, later.getTime() + 3_600_000);

    // The operator's own list, over the real query. An order whose payment the
    // gas pool recorded as a success but which never became a day is money we
    // hold with nothing to show for it, so it comes first and never ages out
    // behind newer orders. This also runs the query at all: the route turns
    // any error into "unavailable", so a broken one would look like an outage
    // rather than a bug.
    const owed = await run((orders) => holdPromotion(orders, { coinKey: `0x${"d9".repeat(32)}`, buyer: OTHER, ...price, now: later }));
    await run((orders) => releasePromotionHold(orders, owed.promotion_id, later));
    await web.query(
      // An executed reservation carries the bytes it executed, their digest and
      // the gas it used: the schema refuses one missing any of them.
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state,
          tx_bytes, digest, effects_status, gas_used)
       VALUES ($1::uuid, 'did:privy:promotions-test', $2, NULL, 'promote', 1000, now(), now(), 'executed',
               '\\x00'::bytea, $3, 'success', 1000)`,
      [owed.promotion_id, OTHER, SEVENTH_DIGEST],
    );
    const response = await createAdminPromotionsRoute(() => web)(new Request("https://blast.test/api/admin/promotions"));
    assert.equal(response.status, 200, "the operator list answers over the real schema");
    const body = await response.json() as Readonly<{
      orders: ReadonlyArray<Readonly<{ promotion_id: string; owes_attention: boolean; payment_status: string | null }>>;
    }>;
    assert.equal(body.orders[0]?.promotion_id, owed.promotion_id, "money owed with nothing shown for it comes first");
    assert.equal(body.orders[0]?.owes_attention, true);
    assert.equal(body.orders[0]?.payment_status, "success");
    assert.equal(body.orders.filter((row) => row.owes_attention).length, 1, "and nothing else is flagged");
  } finally {
    await web.end();
    await database.drop();
  }
});

/**
 * The three ways a payment could have bought less than a day, each one proved
 * by Fable's review probe before it was fixed (PR 598, 2026-12-12). Written as
 * the probe ran them: the real store, the real schema, no mocks.
 */
test("promoted coins: a payment buys one day, and only a day that exists", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "promotions-money-test");
  const run = <Result>(operation: (orders: PromotedOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-promoted")), { label: "promotions-money-test" });
  const price = { amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 24 };
  const coin = (byte: string) => `0x${byte.repeat(32)}`;
  const buyerOf = (byte: string) => `0x${byte.repeat(32)}`;
  try {
    const t0 = new Date("2026-12-12T12:00:00.000Z");
    // Ten minutes on: every hold above has lapsed, and nothing has swept them,
    // because only a buy request sweeps and nobody has bought since.
    const later = new Date(t0.getTime() + 10 * 60_000);

    // Two paid days, and two orders whose buyers closed the tab after paying.
    const first = await run((orders) => holdPromotion(orders, { coinKey: coin("11"), buyer: buyerOf("01"), ...price, now: t0 }));
    const second = await run((orders) => holdPromotion(orders, { coinKey: coin("12"), buyer: buyerOf("02"), ...price, now: t0 }));
    for (const [order, digest] of [[first, DIGEST], [second, SECOND_DIGEST]] as const) {
      assert.equal((await run((orders) => settlePromotion(orders, { id: order.promotion_id, digest, spots: 4, now: t0 }))).status, "paid");
    }
    const lapsedOne = await run((orders) => holdPromotion(orders, { coinKey: coin("13"), buyer: buyerOf("03"), ...price, now: t0 }));
    const lapsedTwo = await run((orders) => holdPromotion(orders, { coinKey: coin("14"), buyer: buyerOf("04"), ...price, now: t0 }));
    const lapsedThree = await run((orders) => holdPromotion(orders, { coinKey: coin("15"), buyer: buyerOf("05"), ...price, now: t0 }));

    // All three pay late. The first two fill the board; the third is a fifth
    // day on four spots, which is what settling an unswept lapsed hold used to
    // write without ever checking the capacity.
    const third = await run((orders) => settlePromotion(orders, { id: lapsedOne.promotion_id, digest: THIRD_DIGEST, spots: 4, now: later }));
    const fourth = await run((orders) => settlePromotion(orders, { id: lapsedTwo.promotion_id, digest: FOURTH_DIGEST, spots: 4, now: later }));
    const fifth = await run((orders) => settlePromotion(orders, { id: lapsedThree.promotion_id, digest: FIFTH_DIGEST, spots: 4, now: later }));
    assert.equal(third.status, "paid", "a late payment still buys its day while a spot is free");
    assert.equal(fourth.status, "paid");
    assert.equal(fifth.status, "no_spot", "the fifth payment is told the board is full, not given a fifth spot");
    const live = await run((orders) => readLivePromotions(orders, new Date(later.getTime() + 1_000)));
    assert.equal(live.length, 4, "four spots, four paid days");
    const offer = await run((orders) => readPromotionOffer(orders, new Date(later.getTime() + 1_000)));
    assert.equal(offer.taken, 4);

    // A day later every day above has ended, so the board is clear again.
    const nextDay = new Date(later.getTime() + 26 * 3_600_000);
    await run((orders) => sweepPromotions(orders, nextDay));

    // Someone pays late for a coin another buyer is paying for. Both payments
    // are honoured: the coin holds one spot and its days run one after the other.
    const mine = await run((orders) => holdPromotion(orders, { coinKey: coin("16"), buyer: buyerOf("06"), ...price, now: nextDay }));
    await run((orders) => releasePromotionHold(orders, mine.promotion_id, nextDay));
    const theirs = await run((orders) => claimPromotionSpot(orders, { coinKey: coin("16"), buyer: buyerOf("07"), ...price, spots: 4, shownEndMs: null, now: nextDay }));
    assert.equal(theirs.status, "held");
    const late = await run((orders) => settlePromotion(orders, { id: mine.promotion_id, digest: SIXTH_DIGEST, spots: 4, now: nextDay }));
    assert.equal(late.status === "paid" && late.order.started_at_ms, nextDay.getTime());
    assert.equal(theirs.status, "held");
    const after = await run((orders) => settlePromotion(orders, {
      id: theirs.status === "held" ? theirs.order.promotion_id : "", digest: SEVENTH_DIGEST, spots: 4, now: nextDay,
    }));
    assert.equal(after.status === "paid" && after.order.started_at_ms, nextDay.getTime() + 24 * 3_600_000);

    // And the read the buy path uses to find a payment of this buyer's that
    // landed after their hold lapsed, so they are never sold the same day
    // twice. It finds their own order for that coin, and nobody else's.
    const away = await run((orders) => holdPromotion(orders, { coinKey: coin("18"), buyer: buyerOf("06"), ...price, now: nextDay }));
    await run((orders) => releasePromotionHold(orders, away.promotion_id, nextDay));
    const own = await run((orders) => readOwnLapsedOrder(orders, { coinKey: coin("18"), buyer: buyerOf("06") }));
    assert.equal(own?.promotion_id, away.promotion_id, "their lapsed order for this coin");
    assert.equal(await run((orders) => readOwnLapsedOrder(orders, { coinKey: coin("18"), buyer: buyerOf("07") })), null,
      "not the other buyer's order for the same coin");
    assert.equal(await run((orders) => readOwnLapsedOrder(orders, { coinKey: coin("17"), buyer: buyerOf("06") })), null,
      "and not their order for a different coin");
  } finally {
    await web.end();
    await database.drop();
  }
});

test("promoted coins: anyone can pay for the next day while this one runs", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "promotions-renew-test");
  const run = <Result>(operation: (orders: PromotedOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-promoted")), { label: "promotions-renew-test" });
  const HOUR = 3_600_000;
  const start = Date.parse("2026-12-22T12:00:00.000Z");
  const at = (hours: number) => new Date(start + hours * HOUR);
  // One spot, so a next day that needed a second one would be refused.
  const claim = (coinKey: string, buyer: string, now: Date, shown: Date | null) => run((orders) => claimPromotionSpot(orders, {
    coinKey, buyer, amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 24, spots: 1, shownEndMs: shown && shown.getTime(), now,
  }));
  const statusOf = (claimed: Awaited<ReturnType<typeof claim>>) => claimed.status === "refused" ? claimed.reason : claimed.status;
  const pay = async (coinKey: string, buyer: string, digest: string, now: Date, shown: Date | null = null) => {
    const claimed = await claim(coinKey, buyer, now, shown);
    if (claimed.status !== "held") return statusOf(claimed);
    const settled = await run((orders) => settlePromotion(orders, { id: claimed.order.promotion_id, digest, spots: 1, now }));
    return settled.status === "paid" ? settled.order : settled.status;
  };
  const days = (order: Awaited<ReturnType<typeof pay>>) =>
    typeof order === "string" ? order : [order.started_at_ms, order.ends_at_ms];
  try {
    assert.deepEqual(days(await pay(CURVE, BUYER, DIGEST, at(0))), [at(0).getTime(), at(24).getTime()]);
    assert.equal(await pay(COIN_TYPE, OTHER, SECOND_DIGEST, at(1)), "no_spot", "another coin waits for the spot");
    assert.equal(await pay(CURVE, BUYER, SECOND_DIGEST, at(1)), "changed", "a press that crosses the first payment never buys a second day");
    const renewal = await claim(CURVE, OTHER, at(1), at(24));
    assert.equal((await claim(CURVE, OTHER, at(1), at(24))).status, "held", "asking twice returns the first hold");
    assert.equal(statusOf(await claim(CURVE, OTHER, at(1), null)), "changed", "but not to an older screen, which would sign for a later start");
    assert.equal(renewal.status, "held");
    assert.deepEqual(days(await pay(CURVE, OTHER, SECOND_DIGEST, at(1), at(24))), [at(24).getTime(), at(48).getTime()],
      "the next day starts when this one ends, whoever pays");
    assert.equal(await pay(CURVE, BUYER, THIRD_DIGEST, at(23), at(48)), "already_promoted", "one day ahead is the most a coin can hold");
    assert.equal(await pay(CURVE, BUYER, THIRD_DIGEST, at(23), at(24)), "changed", "a screen from before that day learns the new end first");

    // One coin, one spot, ending when the last paid day does.
    for (const hour of [2, 30]) {
      const live = await run((orders) => readLivePromotions(orders, at(hour)));
      assert.deepEqual(live.map(({ coinKey, endsAtMs }) => [coinKey, endsAtMs]), [[CURVE, at(48).getTime()]]);
      assert.deepEqual(await run((orders) => readPromotionOffer(orders, at(hour))), { taken: 1, freeAtMs: at(48).getTime() });
    }
    assert.equal(typeof await pay(CURVE, BUYER, THIRD_DIGEST, at(24), at(48)), "object", "a day ahead opens again as each day starts");

    // Taking the coin down takes its later days with it.
    const running = (await run((orders) => readBuyerPromotions(orders, OTHER)))[0];
    assert.equal((await run((orders) => pullPromotion(orders, { id: running!.promotion_id, reason: "content policy", now: at(25) })))?.promotion_id, running!.promotion_id);
    assert.deepEqual(await run((orders) => readLivePromotions(orders, at(50))), []);
    assert.deepEqual((await run((orders) => readBuyerPromotions(orders, BUYER))).map(({ state, ends_at_ms }) => [state, ends_at_ms]).at(-1), ["ended", at(24).getTime()],
      "a day that already ran keeps its record");
    assert.deepEqual(await run((orders) => readPromotionOffer(orders, at(25))), { taken: 0, freeAtMs: null });
  } finally {
    await web.end();
    await database.drop();
  }
});

/** The buying route looks for an earlier payment before the lock; a hold that lapses after that look is caught under it. */
test("promoted coins: a hold that lapsed with a payment on its way never makes way for a second order", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "promotions-owed-test");
  const run = <Result>(operation: (orders: PromotedOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-promoted")), { label: "promotions-owed-test" });
  const bought = new Date("2026-12-11T12:00:00.000Z");
  const claim = (now: Date) => run((orders) => claimPromotionSpot(orders, {
    coinKey: CURVE, buyer: BUYER, amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 24, spots: 4, shownEndMs: null, now,
  }));
  try {
    const held = await claim(bought);
    assert.ok(held.status === "held");
    const id = held.order.promotion_id;
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest)
       VALUES ($1::uuid, 'did:privy:promotions-test', $2, NULL, 'promote', 1000, $4, $4, 'submitted', '\\x00'::bytea, $3)`,
      [id, BUYER, DIGEST, bought],
    );
    const lapsed = new Date(bought.getTime() + PROMOTION_HOLD_MS + 1_000);
    const muchLater = new Date(bought.getTime() + 3_600_000);
    assert.deepEqual(await claim(lapsed), { status: "owed" }, "it may still land");
    await web.query("UPDATE presale_sponsor_reservations SET state = 'executed', effects_status = 'success', gas_used = 1 WHERE id = $1::uuid", [id]);
    assert.deepEqual(await claim(muchLater), { status: "owed" }, "it landed");
    await web.query("UPDATE presale_sponsor_reservations SET state = 'submitted', effects_status = NULL, gas_used = NULL WHERE id = $1::uuid", [id]);
    const fresh = await claim(muchLater);
    assert.ok(fresh.status === "held" && fresh.created, "a payment that never reached Sui does not block the coin for ever");
  } finally {
    await web.end();
    await database.drop();
  }
});

test("promoted coins: a refunded payment never becomes a day, and its buyer can buy again", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "promotions-refund-test");
  const run = <Result>(operation: (orders: PromotedOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-promoted")), { label: "promotions-refund-test" });
  const price = { amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11", hours: 24 };
  /** What Sui says of a transaction, asked for what the buyer is owed. */
  let sui: RefundPayment = "paid";
  const asked: RefundOwed[] = [];
  const route = createAdminPromotionsRoute(() => web, async (_digest, owed) => { asked.push(owed); return sui; });
  const post = (body: object) => route(new Request("https://blast.test/api/admin/promotions", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const mine = crypto.randomUUID();
  const refund = (id: string, note = "25 SUI, sent by Jose", claim: string = mine) => post({ action: "refund", promotion_id: id, note, claim });
  const sent = (id: string, digest: string, replaces?: string, claim: string | undefined = mine) => post({ action: "refund_sent", promotion_id: id, digest, claim, replaces });
  const listed = async (id: string) => {
    const { orders } = await (await route(new Request("https://blast.test/api/admin/promotions"))).json() as Readonly<{
      orders: ReadonlyArray<Readonly<{ promotion_id: string; owes_attention: boolean; refund_due: boolean; refund_started_at: string | null; refund_note: string | null; refunded_at: string | null; refund_digest: string | null; refund_record: string | null }>>;
    }>;
    return { place: orders.findIndex((order) => order.promotion_id === id), order: orders.find((order) => order.promotion_id === id) };
  };
  try {
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 86_400_000 - 60_000);
    const hold = (coinKey: string) => run((orders) => holdPromotion(orders, { coinKey, buyer: BUYER, ...price, now: dayAgo }));
    const [lost, unpaid, running] = [await hold(CURVE), await hold(`0x${"e5".repeat(32)}`), await hold(COIN_TYPE)];
    for (const { promotion_id: id } of [lost, unpaid]) await run((orders) => releasePromotionHold(orders, id, dayAgo));
    for (const [{ promotion_id: id }, digest] of [[lost, DIGEST], [running, SECOND_DIGEST]] as const) {
      await web.query(
        `INSERT INTO presale_sponsor_reservations
           (id, privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, effects_status, gas_used)
         VALUES ($1::uuid, 'did:privy:promotions-refund', $2, NULL, 'promote', 1000, $4, $4, 'executed', '\\x00'::bytea, $3, 'success', 1000)`,
        [id, BUYER, digest, now],
      );
    }
    const settle = (id: string, digest: string, spots = 4) => run((orders) => settlePromotion(orders, { id, digest, spots, now }));
    assert.equal((await settle(running.promotion_id, SECOND_DIGEST)).status, "paid");
    assert.equal((await settle(lost.promotion_id, DIGEST, 0)).status, "no_spot");

    assert.equal((await refund(unpaid.promotion_id)).status, 400, "nobody paid for it");
    assert.equal((await refund(running.promotion_id)).status, 400, "its day is running");
    assert.equal((await refund(lost.promotion_id, " ")).status, 400, "a refund says how");
    assert.equal((await refund(lost.promotion_id)).status, 400, "it is still tried for a spot, by an older release's job too");
    await web.query("UPDATE presale_sponsor_reservations SET expires_at = $2, pool_deadline = $2 WHERE id = $1::uuid", [lost.promotion_id, dayAgo]);
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST)).status, 400, "it was never closed");
    // Both landed, never got a day, and are old enough to refund.
    const other = "0c000000-0000-4000-8000-000000000001";
    await web.query(
      `INSERT INTO mission_control_promoted_coin (id, coin_key, buyer_address, amount_mist, price_version, hours, state, created_at, updated_at)
       SELECT ('0c000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '0x' || lpad(to_hex(n), 64, 'c'), $1, 1, 'v', 24, 'expired', $2, $2 FROM generate_series(1, 205) n`, [OTHER, dayAgo]);
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest, effects_status, gas_used)
       SELECT id, 'did:privy:promotions-refund', $1, NULL, 'promote', 1000, $2, $2, 'executed', '\\x00'::bytea, translate(lpad(right(id::text, 3), 43, '9'), '0', 'A'), 'success', 1000
         FROM mission_control_promoted_coin WHERE buyer_address = $1`, [OTHER, dayAgo]);
    // A closed order whose money was never recorded as sent, however old, stays above everything newer.
    await web.query("UPDATE mission_control_promoted_coin SET created_at = now() - interval '90 days' WHERE id = $1::uuid", [lost.promotion_id]);
    await web.query(
      `INSERT INTO mission_control_promoted_coin (coin_key, buyer_address, amount_mist, price_version, hours, state, updated_at)
       SELECT '0x' || lpad(to_hex(n), 64, '0'), $1, 1, 'v', 24, 'expired', now() - interval '1 day' FROM generate_series(1, 101) n`, [OTHER]);
    assert.equal((await refund(lost.promotion_id)).status, 200);
    assert.equal((await refund(lost.promotion_id)).status, 200, "a lost answer can be asked for again");
    assert.equal((await refund(lost.promotion_id.toUpperCase(), undefined, mine.toUpperCase())).status, 200, "nor do capitals make it another claim, or another order");
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST.slice(4))).status, 400, "a transaction id that isn't whole");
    const second = await refund(lost.promotion_id, "me too", crypto.randomUUID());
    assert.equal(second.status, 409, "only one operator is told to send the money");
    assert.match(await second.text(), /REFUND_CLAIMED.*Send no money/);
    const open = await listed(lost.promotion_id);
    assert.deepEqual([open.place, open.order?.refund_due, open.order?.owes_attention, open.order?.refund_note, open.order?.refunded_at], [205, true, false, "25 SUI, sent by Jose", null], "below 205 newer orders that are owed too, and above all others");
    assert.ok(open.order?.refund_started_at);
    assert.equal(open.order.refund_record, null, "the claim is nobody else's to read");
    assert.equal(await run((orders) => startPromotionRefund(orders, { id: lost.promotion_id, note: "again", now })), null);

    // Every way a payment turns into a day, with spots free: the buyer's own ask, and the job that settles payments.
    assert.equal((await settle(lost.promotion_id, DIGEST)).status, "unchanged");
    await settleUnansweredPayments({ pool: web, clock: () => new Date(now.getTime() + 60_000), spots: () => 4, ask: () => assert.fail("Sui already answered") });
    assert.equal((await run((orders) => readPromotion(orders, lost.promotion_id)))?.state, "expired");
    // An API from before this column does not look at it; the database refuses for it.
    await assert.rejects(web.query(
      `UPDATE mission_control_promoted_coin SET state = 'paid', digest = $2, started_at = now(), ends_at = now() + interval '1 day' WHERE id = $1::uuid`,
      [lost.promotion_id, DIGEST],
    ), /mission_control_promoted_coin_refund_closed/);

    assert.equal((await sent(lost.promotion_id, "not a digest")).status, 400);
    for (const claim of [crypto.randomUUID(), ""]) {
      const others = await post({ action: "refund_sent", promotion_id: lost.promotion_id, digest: THIRD_DIGEST, ...(claim && { claim }) });
      assert.equal(others.status, 409, "nobody else can settle it, with whatever payment");
      const words = await others.text();
      assert.match(words, /REFUND_CLAIMED/);
      assert.doesNotMatch(words, new RegExp(mine));
    }
    for (const [answer, status] of [["not_paid", 400], ["unknown", 503]] as const) {
      sui = answer;
      assert.equal((await sent(lost.promotion_id, THIRD_DIGEST)).status, status, answer);
      assert.equal((await listed(lost.promotion_id)).order?.refund_due, true, "and it stays open");
    }
    assert.deepEqual([asked[0]?.buyer, asked[0]?.coinType, asked[0]?.amount], [BUYER, SUI_COIN_TYPE, PROMOTION_DEFAULT_PRICE_MIST]);
    sui = "paid";
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST, crypto.randomUUID())).status, 409, "there is nothing to correct yet");
    assert.equal((await listed(lost.promotion_id)).order?.refund_due, true, "so it is still owed");
    // The buyer was paid back for a name, and nobody recorded how: this could be that payment.
    const { rows: [name] } = await web.query<{ id: string }>(
      `INSERT INTO mission_control_coin_name (name, coin_key, buyer_address, amount_units, currency, price_version, days, state, refunded_at, refund_note)
       VALUES ('paidback', $1, $2, 1, 'SUI', 'v', 365, 'expired', now(), 'returned 1 SUI') RETURNING id`, [CURVE, BUYER]);
    const missing = await sent(lost.promotion_id, THIRD_DIGEST);
    assert.equal(missing.status, 409);
    assert.match(await missing.text(), new RegExp(`REFUND_MISSING.*paidback.*${name!.id}`));
    await web.query("INSERT INTO mission_control_order_refund (order_id, digest, record_id, recorded_at) VALUES ($1::uuid, $2, gen_random_uuid(), now())", [name!.id, DIGEST]);
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST)).status, 200);
    sui = "unknown";
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST)).status, 200, "a lost answer can be asked for again, also while Sui can't be read");
    sui = "paid";
    assert.equal((await refund(other)).status, 200);
    assert.equal((await sent(other, THIRD_DIGEST)).status, 400, "one transaction pays back one order");
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST)).status, 409, "another one takes its place only when it is named");
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST, crypto.randomUUID())).status, 409);
    await web.query("UPDATE mission_control_promoted_coin SET created_at = now() WHERE id = $1::uuid", [lost.promotion_id]);
    const record = async () => (await listed(lost.promotion_id)).order!.refund_record!;
    const first = await record();
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST, first)).status, 200, "a wrong transaction can be corrected");
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST)).status, 409, "and a late repeat of the wrong one doesn't bring it back");
    assert.equal((await sent(lost.promotion_id, THIRD_DIGEST, await record())).status, 200, "nor is the correction final");
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST, first)).status, 409, "and its own late repeat changes nothing");
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST, await record())).status, 200);
    // One transaction recorded for two orders at once: Sui has said yes to both before either is written.
    const third = "0c000000-0000-4000-8000-000000000003";
    assert.equal((await refund(third)).status, 200);
    const both = await Promise.all([sent(other, THIRD_DIGEST), sent(third, THIRD_DIGEST)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 400], "it is free for its own order, and for one only");
    await assert.rejects(web.query("INSERT INTO mission_control_order_refund VALUES (gen_random_uuid(), $1, gen_random_uuid(), now())", [THIRD_DIGEST]), /mission_control_order_refund_digest_key/);
    const { order: done } = await listed(lost.promotion_id);
    assert.deepEqual([done?.owes_attention, done?.refund_due, done?.refund_digest], [false, false, FOURTH_DIGEST]);
    assert.ok(done?.refunded_at);

    // It was another order's transaction, and this one's money was never sent: one operator opens the refund again and sends it.
    const names = ["sent by Ana", "sent by Ben"] as const;
    const keys = [crypto.randomUUID(), crypto.randomUUID()] as const;
    const claim = (who: 0 | 1, key: string = keys[who]) => post({ action: "refund", promotion_id: lost.promotion_id, note: names[who], claim: key, replaces: done?.refund_record });
    const known = await claim(0, done!.refund_record!);
    assert.equal(known.status, 400);
    assert.match(await known.text(), /REFUND_CLAIM_KNOWN/);
    const claims = await Promise.all([claim(0), claim(1)]);
    assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 409], "only one is told to send the money");
    const won = claims.findIndex(({ status }) => status === 200);
    assert.match(await claims[1 - won]!.text(), /REFUND_CLAIMED.*Send no money/);
    assert.equal((await claim(won as 0 | 1)).status, 200, "a lost answer can be asked for again");
    const { order: due } = await listed(lost.promotion_id);
    assert.deepEqual([due?.owes_attention, due?.refund_due, due?.refund_note, due?.refund_digest, due?.refunded_at], [false, true, names[won], null, null]);
    assert.equal(due?.refund_record, null, "the claim is nobody else's to read");
    // The other operator can't settle it, with the old transaction or any other, which would let them open the refund once more while the first sends.
    const back = await sent(lost.promotion_id, FOURTH_DIGEST, undefined, keys[won]);
    assert.equal(back.status, 409, "the old one never counts for this order again");
    assert.match(await back.text(), /REFUND_REJECTED/);
    for (const [replaces, key] of [[undefined, keys[1 - won]], [done!.refund_record!, mine], [undefined, done!.refund_record!]] as const) {
      const others = await sent(lost.promotion_id, SIXTH_DIGEST, replaces, key);
      assert.equal(others.status, 409);
      assert.match(await others.text(), /REFUND_CLAIMED.*its note in the list says who/);
    }
    assert.equal((await sent(lost.promotion_id, SIXTH_DIGEST, undefined, keys[won])).status, 200);
    assert.equal((await sent(lost.promotion_id, FOURTH_DIGEST, await record())).status, 409, "also once it is settled");
    for (const who of [0, 1] as const) assert.equal((await claim(who)).status, 409, "nor does a late claim open it once more");
    assert.deepEqual([(await listed(lost.promotion_id)).order?.refund_due, (await listed(lost.promotion_id)).order?.refund_digest], [false, SIXTH_DIGEST]);

    assert.equal((await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: BUYER, now }))).lapsed, 0, "a refund is no hold they walked away from");
    assert.equal(await run((orders) => readOwnLapsedOrder(orders, { coinKey: CURVE, buyer: BUYER })), null, "nothing of theirs is waiting");
    const again = await run((orders) => claimPromotionSpot(orders, { coinKey: CURVE, buyer: BUYER, ...price, spots: 4, shownEndMs: null, now }));
    assert.equal(again.status === "held" && again.created, true, "their next boost is a new sale");
  } finally {
    await web.end();
    await database.drop();
  }
});
