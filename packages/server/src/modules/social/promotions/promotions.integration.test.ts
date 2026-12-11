import assert from "node:assert/strict";
import test from "node:test";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { PROMOTION_DEFAULT_PRICE_MIST, PROMOTION_HOLD_MS } from "@blast/core/modules/social/contracts/promotions.ts";

import {
  claimPromotionSpot,
  extendPromotionHold,
  holdPromotion,
  holdsAvailable,
  pullPromotion,
  readBuyerPromotions,
  readLivePromotions,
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

/**
 * The promoted-coin orders over a disposable database, as `blast_web`: the
 * grants the migration gives the runtime role, the live index that stops one
 * coin holding two spots, the unique digest that stops one payment buying two,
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
  const price = { amountMist: PROMOTION_DEFAULT_PRICE_MIST, priceVersion: "2026-12-11" };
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
      /mission_control_promoted_coin_live/,
    );
    const opening = await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: BUYER, now: bought }));
    assert.equal(opening.taken, 1);
    assert.equal(opening.holds, 1);
    assert.equal(opening.coinTaken, false, "the buyer's own hold is theirs to finish, not a refusal");
    assert.equal(opening.ownHold?.promotion_id, held.promotion_id);
    const forOther = await run((orders) => readPromotionOpening(orders, { coinKey: CURVE, buyer: OTHER, now: bought }));
    assert.equal(forOther.coinTaken, true);
    assert.equal(forOther.ownHold, null);

    // The payment lands: the day starts and runs 24 hours.
    const paid = await run((orders) => settlePromotion(orders, { id: held.promotion_id, digest: DIGEST, hours: 24, now: bought }));
    assert.equal(paid?.state, "paid");
    assert.equal(paid?.digest, DIGEST);
    assert.equal(paid?.started_at_ms, bought.getTime());
    assert.equal(paid?.ends_at_ms, bought.getTime() + 24 * 3_600_000);
    // Settling again changes nothing: only a hold becomes a paid day.
    assert.equal(await run((orders) => settlePromotion(orders, { id: held.promotion_id, digest: DIGEST, hours: 24, now: bought })), null);

    const live = await run((orders) => readLivePromotions(orders, new Date(bought.getTime() + 3_600_000)));
    assert.deepEqual(live, [{ coinKey: CURVE, startedAtMs: bought.getTime(), endsAtMs: bought.getTime() + 24 * 3_600_000 }]);
    assert.deepEqual(await run((orders) => readLivePromotions(orders, new Date(bought.getTime() + 25 * 3_600_000))), [],
      "a day that ran out is not live, even before the sweep relabels it");

    // One payment can never buy a second spot.
    const second = await run((orders) => holdPromotion(orders, { coinKey: COIN_TYPE, buyer: BUYER, ...price, now: bought }));
    await assert.rejects(
      run((orders) => settlePromotion(orders, { id: second.promotion_id, digest: DIGEST, hours: 24, now: bought })),
      /mission_control_promoted_coin_digest_key/,
    );
    // A coin type is a key like any other.
    const graduated = await run((orders) => settlePromotion(orders, { id: second.promotion_id, digest: SECOND_DIGEST, hours: 24, now: bought }));
    assert.equal(graduated?.coin_key, COIN_TYPE);

    // An operator takes one down, with the reason the buyer is shown.
    const pulled = await run((orders) => pullPromotion(orders, { id: second.promotion_id, reason: "paid for a coin that broke the content policy", now: bought }));
    assert.equal(pulled?.state, "pulled");
    assert.equal(pulled?.pulled_reason, "paid for a coin that broke the content policy");
    assert.ok(pulled!.ends_at_ms! > pulled!.started_at_ms!, "a pulled day always ends after it started");
    assert.equal(await run((orders) => pullPromotion(orders, { id: second.promotion_id, reason: "again", now: bought })), null);
    // The coin is on sale again the moment it is pulled.
    assert.equal((await run((orders) => readPromotionOpening(orders, { coinKey: COIN_TYPE, buyer: OTHER, now: bought }))).coinTaken, false);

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
    assert.equal((await run((orders) => readPromotion(orders, stretched.promotion_id)))?.state, "held",
      "a payment that can still execute is never swept away");
    const settled = await run((orders) => settlePromotion(orders, { id: stretched.promotion_id, digest: THIRD_DIGEST, hours: 24, now: bought }));
    assert.equal(settled?.state, "paid");

    // A payment that arrives after its hold lapsed still buys the day it paid
    // for: the money is on chain, so the only question left is when the buyer
    // comes back for it.
    const late = await run((orders) => holdPromotion(orders, { coinKey: `0x${"c4".repeat(32)}`, buyer: BUYER, ...price, now: bought }));
    await run((orders) => sweepPromotions(orders, new Date(bought.getTime() + PROMOTION_HOLD_MS + 1_000)));
    assert.equal((await run((orders) => readPromotion(orders, late.promotion_id)))?.state, "expired");
    const revived = await run((orders) => settlePromotion(orders, {
      id: late.promotion_id, digest: FOURTH_DIGEST, hours: 24, now: new Date(bought.getTime() + 600_000),
    }));
    assert.equal(revived?.state, "paid", "a payment is never lost to a lapsed hold");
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
        ...price, spots: 4, now: later,
      }))));
    assert.equal(claims.filter(({ status }) => status === "held").length, 4, "four spots, four holds");
    assert.deepEqual(
      claims.filter((claim) => claim.status === "refused").map((claim) => claim.status === "refused" && claim.reason),
      ["no_spot", "no_spot"],
    );
    assert.equal((await run((orders) => readPromotionOffer(orders, later))).taken, 4);
  } finally {
    await web.end();
    await database.drop();
  }
});
