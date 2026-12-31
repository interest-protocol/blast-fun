import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout } from "node:timers/promises";

import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { COIN_NAME_HOLD_MS } from "@blast/core/modules/social/contracts/coin-names.ts";

import type { RefundOwed, RefundPayment } from "@blast/server/modules/social/promotions/refund-payment.ts";
import { createAdminCoinNamesRoute } from "./admin-route.ts";
import {
  assignCoinName,
  banCoinName,
  claimCoinName,
  extendCoinNameHold,
  closeCoinNameForRefund,
  readBuyerCoinNames,
  readLiveCoinName,
  readOwnLapsedCoinNames,
  releaseCoinNameHold,
  revokeCoinName,
  settleCoinName,
  sweepCoinNames,
  type CoinNameOrders,
} from "./orders.ts";

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const BUYER = `0x${"a1".repeat(32)}`;
const OTHER = `0x${"b2".repeat(32)}`;
const CURVE = `0x${"c3".repeat(32)}`;
const RIVAL = `0x${"e5".repeat(32)}::x69::X69`;
const DIGEST = "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3";
const SECOND_DIGEST = "FsMBsvGs7J1dcVsTnWnwh3iPHaDPF8QnXKvz6E9pADKL";
const THIRD_DIGEST = "7vQ2mD4rKc9XbTn3WfHs6LpYgJ8uZaEe5RkNdMtBxCw1";
const FOURTH_DIGEST = "3kLm8pQrStUvWxYz2aBcDeFgHiJ4nNoP5qRsTuVw6XyZ";
const FIFTH_DIGEST = "6Ckm2BrnXxsSjyG5b17kQQRjoECVrts92RKXVGT8XeqS";

/**
 * Coin names over a disposable database, as `blast_web`: first paid wins, one
 * coin per name, a payment buys one name, a lapsed hold whose money arrived is
 * still owed, the year ends on the clock and an operator can revoke.
 */
test("coin names: first paid wins, one coin per name, and the clock ends the year", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-test" });
  const reader = autocommitReader(web, "launchpad-coin-names", { label: "coin-names-test" });
  const price = { priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365 };
  try {
    const t0 = new Date("2026-12-18T12:00:00.000Z");
    const first = await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now: t0 }));
    assert.equal(first.status, "held");
    assert.ok(first.status === "held" && first.created);
    const id = first.status === "held" ? first.order.order_id : "";

    // Asking again returns the same hold, and a rival cannot take the name.
    const again = await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now: t0 }));
    assert.ok(again.status === "held" && !again.created && again.order.order_id === id);
    assert.deepEqual(
      await run((orders) => claimCoinName(orders, { name: "x69", coinKey: RIVAL, buyer: OTHER, ...price, now: t0 })),
      { status: "refused", reason: "name_taken" },
    );

    // Nothing resolves until it is paid.
    assert.equal(await readLiveCoinName(reader, { name: "x69" }, t0), null);
    const paidAt = new Date(t0.getTime() + 30_000);
    const settled = await run((orders) => settleCoinName(orders, { id, digest: DIGEST, now: paidAt }));
    assert.equal(settled.status, "paid");
    assert.equal(settled.status === "paid" && settled.order.ends_at_ms, paidAt.getTime() + 365 * 86_400_000);
    assert.deepEqual(await readLiveCoinName(reader, { name: "x69" }, paidAt), { name: "x69", coinKey: CURVE, endsAtMs: paidAt.getTime() + 365 * 86_400_000 });
    assert.equal((await readLiveCoinName(reader, { coinKey: CURVE }, paidAt))?.name, "x69");
    // Settling again (the sweep got there first, or a second press) answers the same paid year and changes nothing.
    const resettled = await run((orders) => settleCoinName(orders, { id, digest: DIGEST, now: new Date(paidAt.getTime() + 60_000) }));
    assert.equal(resettled.status, "paid");
    assert.equal(resettled.status === "paid" && resettled.order.ends_at_ms, paidAt.getTime() + 365 * 86_400_000);
    // The buyer pressing Pay again for the name they just paid for gets that year back, not "taken".
    const repress = await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now: paidAt }));
    assert.ok(repress.status === "paid" && repress.order.order_id === id);

    // One payment cannot buy two names.
    const rival = await run((orders) => claimCoinName(orders, { name: "x69army", coinKey: RIVAL, buyer: OTHER, ...price, now: paidAt }));
    assert.equal(rival.status, "held");
    const rivalId = rival.status === "held" ? rival.order.order_id : "";
    await assert.rejects(run((orders) => settleCoinName(orders, { id: rivalId, digest: DIGEST, now: paidAt })));

    // A hold whose payment never came lapses on the clock; one whose money
    // arrived late is still owed the name, unless it was sold since.
    const late = new Date(paidAt.getTime() + COIN_NAME_HOLD_MS * 3);
    await run((orders) => sweepCoinNames(orders, late));
    const owed = await run((orders) => settleCoinName(orders, { id: rivalId, digest: SECOND_DIGEST, now: late }));
    assert.equal(owed.status, "paid");

    // The year ends on the clock even before a sweep relabels it.
    const nextYear = new Date(paidAt.getTime() + 366 * 86_400_000);
    assert.equal(await readLiveCoinName(reader, { name: "x69" }, nextYear), null);

    // An operator revokes, with the reason the buyer is shown, and the name is free.
    const revoked = await run((orders) => revokeCoinName(orders, { id: rivalId, reason: "Impersonates another project", now: late }));
    assert.equal(revoked?.state, "revoked");
    assert.equal(await readLiveCoinName(reader, { name: "x69army" }, late), null);
    const mine = await readBuyerCoinNames(reader, OTHER);
    assert.equal(mine[0]?.revoked_reason, "Impersonates another project");
    const reclaimed = await run((orders) => claimCoinName(orders, { name: "x69army", coinKey: RIVAL, buyer: BUYER, ...price, now: late }));
    assert.equal(reclaimed.status, "held");
  } finally {
    await web.end();
    await database.drop();
  }
});

/** Jose 2026-12-22: a coin holds as many names as people buy for it, each its own year, and every one opens it. */
test("coin names: anyone can buy one coin several names, and the shortest stands for it", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-many-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-many-test" });
  const reader = autocommitReader(web, "launchpad-coin-names", { label: "coin-names-many-test" });
  const price = { priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365 };
  const hold = async (name: string, buyer: string, now: Date) => {
    const claim = await run((orders) => claimCoinName(orders, { name, coinKey: CURVE, buyer, ...price, now }));
    assert.equal(claim.status, "held", name);
    return claim.status === "held" ? claim.order.order_id : "";
  };
  try {
    const t0 = new Date("2026-12-22T12:00:00.000Z");
    // Two people hold two names of one coin at the same time, and both payments land.
    const army = await hold("x69army", BUYER, t0);
    const short = await hold("x69", OTHER, t0);
    const paidAt = new Date(t0.getTime() + 30_000);
    assert.equal((await run((orders) => settleCoinName(orders, { id: army, digest: DIGEST, now: paidAt }))).status, "paid");
    assert.equal((await readLiveCoinName(reader, { coinKey: CURVE }, paidAt))?.name, "x69army");
    assert.equal((await run((orders) => settleCoinName(orders, { id: short, digest: SECOND_DIGEST, now: paidAt }))).status, "paid");
    // A third, granted by an operator, on the same coin.
    assert.equal((await run((orders) => assignCoinName(orders, { name: "x69grind", coinKey: CURVE, owner: BUYER, days: 30, assignedBy: "0xop", now: paidAt }))).status, "granted");
    for (const name of ["x69", "x69army", "x69grind"]) {
      assert.equal((await readLiveCoinName(reader, { name }, paidAt))?.coinKey, CURVE, name);
    }
    assert.equal((await readLiveCoinName(reader, { coinKey: CURVE }, paidAt))?.name, "x69");
    // A hold runs out while its payment is still on its way: the buyer cannot be charged again until it settles.
    const slow = await hold("x69slow", BUYER, paidAt);
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, pool_reservation_id, tx_bytes, digest, gas_budget, expires_at, pool_deadline, state)
       VALUES ($1::uuid, 'did:privy:coin-names-test', $2, NULL, 'coin_name', '1', '\\x01'::bytea, $3, 1000, $4, $4, 'submitted')`,
      [slow, BUYER, THIRD_DIGEST, paidAt],
    );
    const lapsed = new Date(paidAt.getTime() + COIN_NAME_HOLD_MS + 1_000);
    const again = (name: string) => run((orders) => claimCoinName(orders, { name, coinKey: CURVE, buyer: BUYER, ...price, now: lapsed }));
    assert.deepEqual(await again("x69slow"), { status: "refused", reason: "payment_pending" });
    assert.deepEqual(await again("x69other"), { status: "refused", reason: "payment_pending" });
    // The buying route asks the chain about it, before any sweep relabels it and however late the buyer returns.
    for (const at of [lapsed, new Date(lapsed.getTime() + 30 * 86_400_000)]) {
      assert.deepEqual((await readOwnLapsedCoinNames(reader, { buyer: BUYER, now: at })).map((order) => order.order_id), [slow]);
    }
    // Refused before anything lapsed: the hold is still there, and it settles once the payment lands.
    await web.query("UPDATE presale_sponsor_reservations SET state = 'executed', effects_status = 'success', gas_used = 1 WHERE id = $1::uuid", [slow]);
    const landed = await again("x69slow");
    assert.ok(landed.status === "paid" && landed.order.order_id === slow);
    // A paid order whose name is free gets the name, never a refund.
    const lost = await hold("x69lost", OTHER, paidAt);
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, pool_reservation_id, tx_bytes, digest, gas_budget, expires_at, pool_deadline, state)
       VALUES ($1::uuid, 'did:privy:coin-names-test', $2, NULL, 'coin_name', '2', '\\x01'::bytea, $3, 1000, $4, $4, 'submitted')`,
      [lost, OTHER, FOURTH_DIGEST, paidAt],
    );
    await run((orders) => sweepCoinNames(orders, lapsed));
    const taker = await run((orders) => assignCoinName(orders, { name: "x69lost", coinKey: CURVE, owner: BUYER, days: 30, assignedBy: "0xop", now: lapsed }));
    await web.query("UPDATE presale_sponsor_reservations SET state = 'executed', effects_status = 'success', gas_used = 1 WHERE id = $1::uuid", [lost]);
    assert.equal(taker.status, "granted");
    await run((orders) => revokeCoinName(orders, { id: taker.status === "granted" ? taker.order.order_id : "", reason: "Test", now: lapsed }));
    const refund = () => run((orders) => closeCoinNameForRefund(orders, { id: lost, note: "1 USDC", now: lapsed }));
    assert.equal(await refund(), null);
    assert.equal((await readLiveCoinName(reader, { name: "x69lost" }, lapsed))?.coinKey, CURVE);
    // Losing one leaves the others: the next shortest stands for the coin.
    await run((orders) => revokeCoinName(orders, { id: short, reason: "Test", now: paidAt }));
    assert.equal((await readLiveCoinName(reader, { coinKey: CURVE }, paidAt))?.name, "x69army");
  } finally {
    await web.end();
    await database.drop();
  }
});

/** An operator's free grant: live at once with no price or digest, bound by the same one-coin-per-name rule, and removable. */
test("coin names: an operator grants a name without payment and can remove it", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-grant-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-grant-test" });
  const reader = autocommitReader(web, "launchpad-coin-names", { label: "coin-names-grant-test" });
  try {
    const now = new Date("2026-12-18T12:00:00.000Z");
    // The ticker rule is the operator's call: "sui" on a coin whose ticker is X69.
    const grant = await run((orders) => assignCoinName(orders, { name: "sui", coinKey: CURVE, owner: BUYER, days: 30, assignedBy: "0xop · partner", now }));
    assert.equal(grant.status, "granted");
    const order = grant.status === "granted" ? grant.order : null;
    assert.equal(order?.state, "paid");
    assert.equal(order?.price_units, "0");
    assert.equal(order?.digest, null);
    assert.equal(order?.ends_at_ms, now.getTime() + 30 * 86_400_000);
    assert.equal((await readLiveCoinName(reader, { name: "sui" }, now))?.coinKey, CURVE);
    assert.equal((await readBuyerCoinNames(reader, BUYER))[0]?.name, "sui");

    // Same rule as a sale: the name is taken now.
    assert.deepEqual(await run((orders) => assignCoinName(orders, { name: "sui", coinKey: RIVAL, owner: OTHER, days: 365, assignedBy: "0xop", now })), { status: "refused", reason: "name_taken" });
    assert.deepEqual(await run((orders) => claimCoinName(orders, { name: "sui", coinKey: RIVAL, buyer: OTHER, priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365, now })), { status: "refused", reason: "name_taken" });

    // Removing it frees the name at once.
    const removed = await run((orders) => revokeCoinName(orders, { id: order?.order_id ?? "", reason: "Partner deal ended", now }));
    assert.equal(removed?.state, "revoked");
    assert.equal(await readLiveCoinName(reader, { name: "sui" }, now), null);
  } finally {
    await web.end();
    await database.drop();
  }
});

/** A banned name (Jose 2026-12-22) can be neither bought nor granted, and money on its way for one is owed back. */
test("coin names: a banned name is gone for everyone until an operator allows it again", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-ban-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-ban-test" });
  const reader = autocommitReader(web, "launchpad-coin-names", { label: "coin-names-ban-test" });
  const route = createAdminCoinNamesRoute(() => web);
  const act = async (body: unknown) => {
    const response = await route(new Request("https://backend.test/api/admin/coin-names", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() as { changed?: boolean; error?: { message: string } } };
  };
  const now = new Date();
  const claim = (name: string, buyer = BUYER) => run((orders) => claimCoinName(orders, {
    name, coinKey: CURVE, buyer, priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365, now,
  }));
  const grant = (name: string) => run((orders) => assignCoinName(orders, { name, coinKey: CURVE, owner: OTHER, days: 30, assignedBy: "0xop", now }));
  try {
    // Banned before anyone has it.
    assert.equal((await act({ action: "ban", name: "x69scam", reason: "Impersonates X69" })).body.changed, true);
    assert.equal((await act({ action: "ban", name: "x69scam", reason: "again" })).body.changed, false);
    assert.deepEqual(await claim("x69scam"), { status: "refused", reason: "reserved" });
    assert.deepEqual(await grant("x69scam"), { status: "refused", reason: "name_banned" });

    // A live name cannot be banned on its own; removing it can ban it in the same press.
    const live = await grant("x69army");
    assert.equal((await act({ action: "ban", name: "x69army", reason: "stolen" })).status, 409);
    assert.ok(await readLiveCoinName(reader, { name: "x69army" }, now));
    const order_id = live.status === "granted" ? live.order.order_id : "";
    assert.equal((await act({ action: "revoke", order_id, reason: "Stolen name", ban: true })).status, 200);
    assert.equal(await readLiveCoinName(reader, { name: "x69army" }, new Date()), null);
    assert.deepEqual(await claim("x69army"), { status: "refused", reason: "reserved" });

    // Banned while a buyer was signing: the payment lands, the name never opens, and the order is not "paid".
    const held = await claim("x69moon");
    const id = held.status === "held" ? held.order.order_id : "";
    const extend = () => run((orders) => extendCoinNameHold(orders, id, new Date(now.getTime() + COIN_NAME_HOLD_MS * 2), now));
    // The ban is still being saved when the payment is asked for: the payment waits, then is not handed out.
    let extending: Promise<boolean> | undefined;
    await run(async (orders) => {
      await banCoinName(orders, { name: "x69moon", reason: "Impersonates", now: new Date() });
      extending = extend();
      await setTimeout(200);
    });
    assert.equal(await extending, false, "nobody is asked to pay for a banned name");
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, pool_reservation_id, tx_bytes, digest, gas_budget, expires_at, pool_deadline, state, effects_status, gas_used)
       VALUES ($1::uuid, 'did:privy:coin-names-test', $2, NULL, 'coin_name', '9', '\\x01'::bytea, $3, 1000, $4, $4, 'executed', 'success', 1)`,
      [id, BUYER, DIGEST, now],
    );
    assert.deepEqual(await run((orders) => settleCoinName(orders, { id, digest: DIGEST, now })), { status: "taken" });
    const later = new Date(now.getTime() + COIN_NAME_HOLD_MS * 3);
    await run((orders) => sweepCoinNames(orders, later));
    assert.equal(await readLiveCoinName(reader, { name: "x69moon" }, now), null);
    const owed = async () => (await (await route(new Request("https://backend.test/api/admin/coin-names"))).json() as { orders: { order_id: string; owes_attention: boolean }[] })
      .orders.find((order) => order.order_id === id)?.owes_attention;
    assert.equal(await owed(), true, "the payment is owed a refund");

    // A name the code already reserves needs no ban.
    assert.equal((await act({ action: "ban", name: "bitcoin", reason: "x" })).status, 400);

    const listed = await (await route(new Request("https://backend.test/api/admin/coin-names"))).json() as { banned: { name: string; reason: string }[] };
    assert.deepEqual(listed.banned.map(({ name, reason }) => [name, reason]), [
      ["x69moon", "Impersonates"], ["x69army", "Stolen name"], ["x69scam", "Impersonates X69"],
    ]);
    assert.equal((await act({ action: "unban", name: "x69scam", reason: "Mistake" })).body.changed, true);
    assert.equal((await claim("x69scam")).status, "held");
    // Allowed again before the refund: the buyer gets the name they paid for, and nothing is owed.
    assert.equal((await act({ action: "unban", name: "x69moon", reason: "Not a scam" })).body.changed, true);
    await run((orders) => sweepCoinNames(orders, later));
    assert.equal((await readLiveCoinName(reader, { name: "x69moon" }, later))?.name, "x69moon");
    assert.equal(await owed(), false);
    const { rows } = await web.query<{ action: string; target: string; reason: string }>("SELECT action, target, reason FROM social_operator_log ORDER BY acted_at");
    assert.deepEqual(rows.map((row) => [row.action, row.target]), [
      ["coin_name.ban", "x69scam"], ["coin_name.ban", "x69army"], ["coin_name.unban", "x69scam"], ["coin_name.unban", "x69moon"],
    ]);
  } finally {
    await web.end();
    await database.drop();
  }
});

/** Two asks can share a hold: one hands its payment over while the other fails, and the name must not go back on sale under it. */
test("coin names: a hold whose payment is out is never released", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-release-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-release-test" });
  const now = new Date("2026-12-18T12:00:00.000Z");
  const claim = (buyer: string) => run((orders) => claimCoinName(orders, {
    name: "x69", coinKey: CURVE, buyer, priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365, now,
  }));
  try {
    const held = await claim(BUYER);
    assert.ok(held.status === "held");
    const id = held.order.order_id;
    // Even a payment that ends before the hold does counts as out.
    assert.equal(await run((orders) => extendCoinNameHold(orders, id, now, now)), true);
    await run((orders) => releaseCoinNameHold(orders, id, now));
    const again = await claim(BUYER);
    assert.ok(again.status === "held" && !again.created && again.order.order_id === id);
    assert.deepEqual(await claim(OTHER), { status: "refused", reason: "name_taken" });
  } finally {
    await web.end();
    await database.drop();
  }
});

/** Jose 2026-12-23: the operator's list shows names someone paid for or was given, and orders that owe or returned money. */
test("coin names: the operator's list leaves out an order nobody paid", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-list-test");
  try {
    await withTransaction(web, (transaction) => assignCoinName(transaction.forModule("launchpad-coin-names"), {
      name: "given", coinKey: CURVE, owner: OTHER, days: 30, assignedBy: "0xop", now: new Date(),
    }), { label: "coin-names-list-test" });
    await web.query(
      `INSERT INTO mission_control_coin_name (name, coin_key, buyer_address, amount_units, currency, price_version, days, state, holds_until, refunded_at, refund_note)
       VALUES ('waiting', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'held', now() + interval '2 minutes', NULL, NULL),
              ('walkedaway', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', NULL, NULL, NULL),
              ('failed', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', NULL, NULL, NULL),
              ('noanswer', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', NULL, NULL, NULL),
              ('onitsway', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', NULL, NULL, NULL),
              ('refunded', $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', NULL, now(), 'returned 1 SUI')`,
      [CURVE, BUYER],
    );
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, pool_reservation_id, tx_bytes, digest, gas_budget, expires_at, pool_deadline, state, effects_status, gas_used)
       SELECT o.id, 'did:privy:coin-names-test', $1, NULL, 'coin_name', p.pool, '\\x01'::bytea, p.digest, 1000, now(), now(), p.state, p.effects, p.gas
         FROM mission_control_coin_name o
         JOIN (VALUES ('onitsway', '7', $2, 'executed', 'success', 1), ('failed', '8', $3, 'failed_execution', 'failure', 1),
                      ('noanswer', '9', $4, 'unconfirmed', NULL, NULL)) p (name, pool, digest, state, effects, gas) ON p.name = o.name`,
      [BUYER, DIGEST, SECOND_DIGEST, THIRD_DIGEST],
    );
    const response = await createAdminCoinNamesRoute(() => web)(new Request("https://backend.test/api/admin/coin-names"));
    const { orders } = await response.json() as { orders: { name: string }[] };
    assert.deepEqual(orders.map(({ name }) => name).sort(), ["given", "noanswer", "onitsway", "refunded"]);
  } finally {
    await web.end();
    await database.drop();
  }
});

test("coin names: an order closed for a refund never becomes a name, and stays owed until its money is recorded as sent", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-refund-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-refund-test" });
  /** What Sui says of a transaction, asked for what the buyer is owed. */
  let sui: RefundPayment = "paid";
  const asked: RefundOwed[] = [];
  const route = createAdminCoinNamesRoute(() => web, async (_digest, owed) => { asked.push(owed); return sui; });
  const ask = (action: string, id: string, rest: object) => route(new Request("https://backend.test/api/admin/coin-names", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, order_id: id, ...rest }),
  }));
  const post = async (action: string, id: string, rest: object) => (await ask(action, id, rest)).status;
  const claim = crypto.randomUUID();
  const sent = (id: string, digest: string, replaces?: string) => post("refund_sent", id, { digest, claim, replaces });
  const list = async () => (await (await route(new Request("https://backend.test/api/admin/coin-names"))).json() as {
    orders: { order_id: string; owes_attention: boolean; refund_due: boolean; refunded_at: string | null; refund_note: string | null; refund_digest: string | null; refund_record: string | null; refund_transaction_missing: boolean }[];
  }).orders;
  const listed = async (id: string) => (await list()).find((order) => order.order_id === id);
  try {
    const now = new Date();
    // Paid orders which lost their names to an operator's grant, and 205 newer ones like them.
    await web.query(
      `INSERT INTO mission_control_coin_name (name, coin_key, buyer_address, amount_units, currency, price_version, days, state, created_at, updated_at)
       SELECT 'lost' || n, $1, $2, 1000000000, 'SUI', 'admin-3', 365, 'expired', $3::timestamptz - make_interval(days => 8, mins => n), $3::timestamptz - interval '8 days' FROM generate_series(1, 208) n`,
      [CURVE, BUYER, now]);
    await web.query(
      `INSERT INTO presale_sponsor_reservations
         (id, privy_did, sender, presale_id, intent, tx_bytes, digest, gas_budget, expires_at, pool_deadline, state, effects_status, gas_used)
       SELECT id, 'did:privy:coin-names-test', $1, NULL, 'coin_name', '\\x01'::bytea, translate(lpad(substr(name, 5), 43, '9'), '0', 'A'), 1000, now(), now(), 'executed', 'success', 1
         FROM mission_control_coin_name`, [BUYER]);
    const { rows } = await web.query<{ id: string }>("SELECT id FROM mission_control_coin_name ORDER BY created_at LIMIT 6");
    const [oldest, second, third, fourth, fifth, sixth] = rows.map(({ id }) => id) as [string, string, string, string, string, string];
    await web.query("UPDATE presale_sponsor_reservations SET digest = $2 WHERE id = $1::uuid", [oldest, DIGEST]);

    assert.equal(await sent(oldest, SECOND_DIGEST), 400, "it was never closed");
    assert.equal(await post("refund", oldest, { note: "Jose sends 1 SUI", claim }), 200);
    assert.equal(await post("refund", oldest, { note: "Jose sends 1 SUI", claim }), 200, "a lost answer can be asked for again");
    assert.equal(await post("refund", oldest, { note: "me too", claim: crypto.randomUUID() }), 409, "only one operator is told to send the money");
    for (const spelled of [claim.toUpperCase(), claim]) assert.equal(await post("refund", oldest.toUpperCase(), { note: "Jose sends 1 SUI", claim: spelled }), 200, "nor do capitals make it another claim, or another order");
    const due = await listed(oldest);
    assert.deepEqual([due?.owes_attention, due?.refund_due, due?.refund_note, due?.refund_digest], [false, true, "Not sent yet: Jose sends 1 SUI", null], "listed below 207 newer orders that are owed too");
    assert.equal(due?.refund_record, null, "the claim is nobody else's to read");
    assert.equal(await post("refund_sent", oldest, { digest: SECOND_DIGEST }), 409, "and only it settles the refund");
    assert.equal((await list()).length, 208);

    // The name is free, and every way to it stays closed while the money is on its way back.
    assert.equal((await run((orders) => settleCoinName(orders, { id: oldest, digest: DIGEST, now }))).status, "unchanged");
    assert.equal((await readOwnLapsedCoinNames(autocommitReader(web, "launchpad-coin-names", { label: "coin-names-refund-test" }), { buyer: BUYER, now })).some((order) => order.order_id === oldest), false);
    const again = await run((orders) => claimCoinName(orders, { name: "lost208", coinKey: CURVE, buyer: BUYER, priceMist: 1_000_000_000n, priceVersion: "admin-3", days: 365, now }));
    assert.equal(again.status === "held" && again.created, true, "their next order is a new sale");
    const { rows: recent } = await web.query("SELECT 1 FROM mission_control_coin_name WHERE state = 'expired' AND updated_at > $1::timestamptz - interval '1 hour'", [now]);
    assert.equal(recent.length, 0, "a refund is no hold they walked away from");

    assert.equal(await sent(oldest, "not a digest"), 400);
    for (const [answer, status] of [["not_paid", 400], ["unknown", 503]] as const) {
      sui = answer;
      assert.equal(await sent(oldest, SECOND_DIGEST), status, answer);
      assert.equal((await listed(oldest))?.refund_due, true, "and it stays open");
    }
    assert.deepEqual([asked[0]?.buyer, asked[0]?.coinType, asked[0]?.amount], [BUYER, SUI_COIN_TYPE, 1_000_000_000n]);
    sui = "paid";
    assert.equal(await sent(oldest, SECOND_DIGEST), 200);
    sui = "unknown";
    assert.equal(await sent(oldest, SECOND_DIGEST), 200, "a lost answer can be asked for again, also while Sui can't be read");
    sui = "paid";
    const done = await listed(oldest);
    assert.deepEqual([done?.owes_attention, done?.refund_due, done?.refund_digest], [false, false, SECOND_DIGEST]);

    assert.equal(await post("refund", second, { note: "Jose", claim }), 200);
    assert.equal(await sent(second, SECOND_DIGEST), 400, "one transaction pays back one order");
    // The admin website's button came after the money, so two operators could each send it: it closes nothing any more, whatever its note says.
    for (const note of ["returned 1 SUI", `returned 1 SUI, tx ${THIRD_DIGEST}`, `returned 1 SUI, tx ${THIRD_DIGEST.slice(4)}`]) for (const id of [third, oldest]) {
      const pressed = await ask("refunded", id, { note });
      assert.equal(pressed.status, 409);
      assert.match(await pressed.text(), /REFUND_CLAIM_FIRST.*send none.*send no more/);
    }
    assert.deepEqual([(await listed(third))?.owes_attention, (await listed(third))?.refunded_at, (await listed(oldest))?.refund_digest], [true, null, SECOND_DIGEST], "nothing changed");
    // One that an API from before claims closed: nothing is due, but it stays on top until a transaction shows its money.
    const closedBefore = (id: string) => web.query("UPDATE mission_control_coin_name SET refunded_at = now(), refund_note = 'returned 1 SUI' WHERE id = $1::uuid", [id]);
    await closedBefore(third);
    assert.equal(await post("refund", third, { note: "Ana", claim: crypto.randomUUID() }), 400, "nobody is told to send its money again");
    const before = await listed(third);
    assert.deepEqual([before?.owes_attention, before?.refund_due, before?.refund_transaction_missing, before?.refund_note], [false, false, true, "Transaction missing: returned 1 SUI"]);
    const order = await list();
    assert.equal(order.findIndex(({ owes_attention: owes }) => !owes), 205);
    assert.deepEqual(order.slice(205).map(({ refund_digest: digest }) => digest), [null, null, SECOND_DIGEST], "after all that are owed, before all others");
    // Until then no other refund of this buyer can be recorded: one payment could be shown for both.
    assert.equal(await sent(second, FOURTH_DIGEST), 409);
    await closedBefore(fourth);
    assert.deepEqual([(await listed(fourth))?.refund_transaction_missing, (await listed(fourth))?.refund_digest], [true, null]);
    const early = await ask("refund_sent", fourth, { digest: FOURTH_DIGEST });
    assert.equal(early.status, 409, "of two that miss theirs, the one closed first comes first");
    assert.match(await early.text(), new RegExp(`REFUND_MISSING.*lost206.*for order ${third}`));
    // The transaction can still be added, but not one that paid a boost back.
    await web.query("INSERT INTO mission_control_order_refund VALUES (gen_random_uuid(), $1, gen_random_uuid(), now())", [THIRD_DIGEST]);
    assert.equal(await sent(third, THIRD_DIGEST), 400, "a boost was paid back with it");
    await web.query("UPDATE mission_control_coin_name SET currency = 'USDC' WHERE id = $1::uuid", [third]);
    assert.equal(await sent(third, FOURTH_DIGEST), 200, "the fourth's, by mistake");
    assert.equal((await listed(third))?.refund_note, "returned 1 SUI");
    assert.equal(asked.at(-1)?.coinType, USDC_COIN_TYPE, "an order from before names cost SUI is paid back in USDC");
    const used = await ask("refund_sent", fourth, { digest: FOURTH_DIGEST });
    assert.equal(used.status, 400);
    assert.match(await used.text(), new RegExp(`REFUND_USED.*of order ${third}`));
    // A wrong transaction can be corrected by naming its record, also while the fourth misses its own, and is free for its own order.
    assert.equal(await sent(third, DIGEST), 409);
    assert.equal(await sent(third, DIGEST, (await listed(third))!.refund_record!), 200);
    assert.equal(await sent(fourth, FOURTH_DIGEST), 200);
    assert.equal(await sent(second, SECOND_DIGEST), 400);

    // Money that went out without a claim: the order is taken on afterwards, and its transaction recorded.
    assert.equal(await post("refund", fifth, { note: "Jose, sent already", claim }), 200);
    for (const cut of [FIFTH_DIGEST.slice(4), `${FIFTH_DIGEST} `, `tx ${FIFTH_DIGEST}`]) assert.equal(await sent(fifth, cut), 400, "a transaction id that isn't whole");
    assert.equal((await listed(fifth))?.refund_due, true, "it is still owed");
    assert.equal(await sent(fifth, FIFTH_DIGEST), 200);
    assert.equal(await sent(second, FIFTH_DIGEST), 400, "and it pays back no other order");

    // Two transactions on each other's orders: opening one refund again frees its transaction for the other.
    const record = async (id: string) => (await listed(id))!.refund_record!;
    const wrong = await record(fourth);
    assert.equal(await sent(fourth, FIFTH_DIGEST, wrong), 400);
    assert.equal(await sent(fifth, FOURTH_DIGEST, await record(fifth)), 400);
    const keys = { Ana: crypto.randomUUID(), Ben: crypto.randomUUID() };
    const claims = await Promise.all(Object.entries(keys).map(([note, key]) => ask("refund", fourth, { note, claim: key, replaces: wrong })));
    assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 409], "only one operator takes it on");
    const reopened = await listed(fourth);
    assert.deepEqual([reopened?.owes_attention, reopened?.refund_due, reopened?.refund_transaction_missing, reopened?.refund_digest], [false, true, false, null]);
    assert.match(reopened!.refund_note!, /^Not sent yet: (Ana|Ben)$/);
    const key = Object.values(keys)[claims.findIndex(({ status }) => status === 200)]!;
    assert.equal(await post("refund_sent", fourth, { digest: FOURTH_DIGEST, claim: key }), 409, "the old one never counts for this order again");
    assert.equal(await sent(fifth, FOURTH_DIGEST, await record(fifth)), 200);
    assert.equal(await sent(fourth, FIFTH_DIGEST), 409, "with somebody else's claim");
    assert.equal(await post("refund_sent", fourth, { digest: FIFTH_DIGEST, claim: key }), 200);
    assert.equal(await post("refund", fourth, { note: "Ana", claim: keys.Ana, replaces: wrong }), 409, "nor does a late claim open it once more");
    assert.equal(await post("refund", second, { note: "Ana", claim: keys.Ana, replaces: wrong }), 409, "somebody else took this one on");

    // Nothing closes while a transaction is being recorded.
    const recording = await web.connect();
    try {
      await recording.query("BEGIN; SELECT pg_advisory_xact_lock(hashtext('mission_control_order_refund'))");
      const closing = post("refund", sixth, { note: "Jose", claim });
      assert.equal(await Promise.race([closing, setTimeout(300, "waits")]), "waits");
      await recording.query("COMMIT");
      assert.equal(await closing, 200);
    } finally {
      recording.release();
    }
  } finally {
    await web.end();
    await database.drop();
  }
});

/** Holds the server gave up never count against anyone; walked-away holds on one coin cool it down for everyone. */
test("coin names: released holds are free, and a buyer who keeps walking away from one coin waits", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-holds-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-holds-test" });
  const price = { priceMist: 1_000_000_000n, priceVersion: "2026-12-18", days: 365 };
  try {
    let now = new Date("2026-12-18T12:00:00.000Z");
    // Five "not enough USDC" answers in a row: each hold is released, none counts.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const held = await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now }));
      assert.equal(held.status, "held");
      await run((orders) => releaseCoinNameHold(orders, held.status === "held" ? held.order.order_id : "", now));
    }
    assert.equal((await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now }))).status, "held");
    now = new Date(now.getTime() + COIN_NAME_HOLD_MS * 2);
    await run((orders) => sweepCoinNames(orders, now));

    // One buyer walks away from the same coin three times in an hour (spaced
    // past the ten-minute limit): that buyer waits, everyone else can still buy.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      now = new Date(now.getTime() + 11 * 60_000);
      assert.equal((await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now }))).status, "held");
      now = new Date(now.getTime() + COIN_NAME_HOLD_MS * 2);
      await run((orders) => sweepCoinNames(orders, now));
    }
    now = new Date(now.getTime() + 11 * 60_000);
    assert.deepEqual(
      await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: BUYER, ...price, now })),
      { status: "refused", reason: "coin_busy" },
    );
    assert.equal((await run((orders) => claimCoinName(orders, { name: "x69", coinKey: CURVE, buyer: OTHER, ...price, now }))).status, "held");
    // The same buyer can still try another coin, and this one again an hour later.
    assert.equal((await run((orders) => claimCoinName(orders, { name: "x69army", coinKey: RIVAL, buyer: BUYER, ...price, now }))).status, "held");
  } finally {
    await web.end();
    await database.drop();
  }
});

/** Jose 2026-12-23: names cost SUI. A server from before that writes no coin, and it charges USDC. */
test("coin names: an order opened in USDC still becomes its name, and is never handed out again as SUI", { skip: !url }, async () => {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "coin-names-usdc-test");
  const run = <Result>(operation: (orders: CoinNameOrders) => Promise<Result>) =>
    withTransaction(web, (transaction) => operation(transaction.forModule("launchpad-coin-names")), { label: "coin-names-usdc-test" });
  const now = new Date("2026-12-23T12:00:00.000Z");
  const ask = (name: string) => run((orders) => claimCoinName(orders, {
    name, coinKey: CURVE, buyer: BUYER, priceMist: 1_000_000_000n, priceVersion: "admin-3", days: 365, now,
  }));
  try {
    const { rows: [old] } = await web.query<{ id: string }>(
      `INSERT INTO mission_control_coin_name (name, coin_key, buyer_address, amount_units, price_version, days, state, holds_until, created_at, updated_at)
       VALUES ('x69', $1, $2, 1000000, 'admin-2', 365, 'held', $3::timestamptz + interval '2 minutes', $3, $3) RETURNING id`,
      [CURVE, BUYER, now],
    );
    assert.ok(old);
    assert.deepEqual(await ask("x69"), { status: "refused", reason: "payment_pending" });
    const next = await ask("x69army");
    assert.ok(next.status === "held", "another name is a new order, in SUI");
    assert.deepEqual([next.order.price_units, next.order.currency], ["1000000000", "SUI"]);

    const settled = await run((orders) => settleCoinName(orders, { id: old.id, digest: DIGEST, now }));
    assert.ok(settled.status === "paid");
    assert.equal(settled.order.price_units, "1000000");
    assert.ok(!("currency" in settled.order), "the page that paid in USDC refuses a field it does not know");

    assert.equal((await run((orders) => settleCoinName(orders, { id: next.order.order_id, digest: SECOND_DIGEST, now }))).status, "paid");
    const listed = await (await createAdminCoinNamesRoute(() => web)(new Request("https://backend.test/api/admin/coin-names"))).json() as { orders: { name: string; price_units?: string; price_mist?: string }[] };
    assert.deepEqual(
      listed.orders.map(({ name, price_units, price_mist }) => [name, price_units, price_mist]).sort(),
      [["x69", "1000000", undefined], ["x69army", undefined, "1000000000"]],
    );
  } finally {
    await web.end();
    await database.drop();
  }
});
