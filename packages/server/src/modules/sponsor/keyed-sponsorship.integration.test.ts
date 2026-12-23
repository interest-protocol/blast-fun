import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { urlAs } from "../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../core/test/fixtures/modules/database/template.ts";
import { fixtureChainNode, SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { kindOf, SENDER } from "../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import { CAP, CLOCK, DID, fixtureChain, identity, MemoryLimiter, SPONSOR } from "../../../test/fixtures/modules/sponsor/route-fixtures.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { createPresaleDeploymentGate } from "@blast/core/modules/presale/deployment/service.ts";
import { claimCoinName, settleCoinName } from "@blast/server/modules/social/coin-names/orders.ts";
import { claimPromotionSpot, settlePromotion } from "@blast/server/modules/social/promotions/orders.ts";
import { promotionPayment } from "@blast/server/modules/social/promotions/payment.ts";

import { PostgresSponsorExecutions } from "./executions.ts";
import { PostgresSponsorReservations } from "./reservations.ts";
import { createSponsorService } from "./service.ts";

/**
 * Every keyed payment over the real tables, as `blast_web`: a boost and a coin
 * name from their order to the paid row, and the bridge, whose budget attempt
 * must name a bridge claim (migration 0133). The in-memory store has no foreign
 * keys, so only this file sees one refuse a payment.
 */

const url = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const COIN = `0x${"c3".repeat(32)}`;
const AMOUNT = 1_000_000_000n;

/** What a payment's bytes take from the buyer's address balance: each amount and its coin. */
function withdrawals(bytes: string) {
  const { inputs } = bcs.TransactionData.parse(fromBase64(bytes)).V1!.kind.ProgrammableTransaction!;
  return inputs.flatMap(({ FundsWithdrawal: taken }) => taken ? [[taken.reservation.MaxAmountU64, normalizeStructTag(taken.typeArg.Balance)]] : []);
}

async function open() {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000,
    lockTimeoutMs: 2_000, max: 6, statementTimeoutMs: 5_000,
  }, "keyed-sponsorship-test");
  const limits = new MemoryLimiter();
  const reservations = new PostgresSponsorReservations(web);
  const sponsor = createSponsorService({
    deployment: createPresaleDeploymentGate({ environment: identity(), node: async () => fixtureChainNode(SUI_MAINNET_CHAIN_IDENTIFIER) }),
    wallets: { require: async () => SENDER },
    chain: fixtureChain().chain,
    reservations,
    executions: { today: async () => ({ allowed: false }) },
    limits,
    config: () => ({ sponsorAddress: SPONSOR, maxGasMist: CAP, swapTargets: [], tradeFee: () => null }),
    clock: () => CLOCK,
  });
  // Paid from the address balance, whose withdrawal names its coin: two owned coins would look the same.
  const payment = await kindOf(promotionPayment({ buyer: SENDER, treasury: normalizeSuiAddress("0xb1a57"), amountMist: AMOUNT }), { source: "address balance", amount: AMOUNT, sender: SENDER });
  const request = { caller: { kind: "privy", did: DID }, presaleId: null, sender: SENDER, kindBytes: bcs.TransactionKind.serialize(payment).toBytes(), ip: "203.0.113.7" } as const;
  return {
    web, sponsor, request, limits,
    /** Runs `rival` once, right before the sponsor's next `open` or `claim`: another ask that got there first. */
    before(step: "open" | "claim", rival: () => Promise<unknown>) {
      const real = reservations[step].bind(reservations) as (...given: unknown[]) => Promise<never>;
      reservations[step] = async (...given: unknown[]) => {
        delete (reservations as Partial<typeof reservations>)[step];
        await rival();
        return real(...given);
      };
    },
    attempts: async () => (await web.query("SELECT reservation_id::text AS id, state FROM presale_sponsor_budget_attempts")).rows,
    reservations: async () => (await web.query("SELECT id::text AS id, intent, state FROM presale_sponsor_reservations")).rows,
    /** The gas pool's half: the signed bytes go out once and the chain confirms them. */
    async execute(id: string) {
      const executions = new PostgresSponsorExecutions(web);
      const row = await executions.find(id, DID);
      assert.ok(row);
      assert.equal(await executions.submit(id, DID, CLOCK), true);
      assert.equal(await executions.settle(id, { status: "success", gasUsed: 1n }, CLOCK), true);
      return row.digest;
    },
    async [Symbol.asyncDispose]() {
      await web.end();
      await database.drop();
    },
  };
}

test("a boost is paid for: its order becomes sponsored bytes, then a paid day", { skip: !url }, async () => {
  await using s = await open();
  const claim = await withTransaction(s.web, (transaction) => claimPromotionSpot(transaction.forModule("launchpad-promoted"), {
    coinKey: COIN, buyer: SENDER, amountMist: AMOUNT, priceVersion: "test", hours: 24, spots: 4, shownEndMs: null, now: CLOCK,
  }), { label: "test.boost" });
  assert.equal(claim.status, "held");
  const id = claim.order.promotion_id;
  const boost = { ...s.request, intent: "promote", reservationId: id } as const;

  const first = await s.sponsor.sponsorPromote(boost);
  assert.equal(first.reservation_id, id);
  assert.deepEqual(await s.sponsor.recoverPromote({ reservationId: id, accountKey: DID, sender: SENDER }), first);
  assert.deepEqual(await s.reservations(), [{ id, intent: "promote", state: "reserved" }]);
  assert.deepEqual(await s.attempts(), []);

  const digest = await s.execute(id);
  const settled = await withTransaction(s.web, (transaction) =>
    settlePromotion(transaction.forModule("launchpad-promoted"), { id, digest, spots: 4, now: CLOCK }), { label: "test.boost_settle" });
  assert.equal(settled.status, "paid");
});

test("a coin name is paid for: its order becomes sponsored bytes, then a paid name", { skip: !url }, async () => {
  await using s = await open();
  const claim = await withTransaction(s.web, (transaction) => claimCoinName(transaction.forModule("launchpad-coin-names"), {
    name: "nogas", coinKey: COIN, buyer: SENDER, priceMist: AMOUNT, priceVersion: "test", days: 365, now: CLOCK,
  }), { label: "test.name" });
  assert.equal(claim.status, "held");
  const id = claim.order.order_id;
  const answer = await s.sponsor.sponsorCoinName({ ...s.request, intent: "coin_name", reservationId: id });
  assert.equal(answer.reservation_id, id);
  assert.deepEqual(withdrawals(answer.transaction_bytes), [[String(AMOUNT), SUI_COIN_TYPE]], "the bytes to sign pay the order's price in SUI");
  assert.deepEqual(await s.reservations(), [{ id, intent: "coin_name", state: "reserved" }]);
  assert.deepEqual(await s.attempts(), []);

  const digest = await s.execute(id);
  const settled = await withTransaction(s.web, (transaction) =>
    settleCoinName(transaction.forModule("launchpad-coin-names"), { id, digest, now: CLOCK }), { label: "test.name_settle" });
  assert.equal(settled.status, "paid");
});

test("two presses at once for one order both get the first one's bytes, even on the buyer's last open slot", { skip: !url }, async () => {
  await using s = await open();
  await s.sponsor.sponsorCoinName({ ...s.request, intent: "coin_name", reservationId: randomUUID() });
  for (const step of ["open", "claim"] as const) {
    const boost = { ...s.request, intent: "promote", reservationId: randomUUID() } as const;
    let winner: unknown;
    s.before(step, async () => { winner = await s.sponsor.sponsorPromote(boost); });
    const loser = await s.sponsor.sponsorPromote(boost);
    assert.ok(winner, step);
    assert.deepEqual(loser, winner, step);
    await s.execute(boost.reservationId);
  }
  assert.equal((await s.reservations()).length, 3);
});

test("one buyer holds two unsigned payments at most, and a refused order is paid for once a slot frees", { skip: !url }, async () => {
  await using s = await open();
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  const paid = await s.sponsor.sponsorPromote({ ...s.request, intent: "promote", reservationId: first });
  await s.sponsor.sponsorCoinName({ ...s.request, intent: "coin_name", reservationId: second });
  const ask = () => s.sponsor.sponsorPromote({ ...s.request, intent: "promote", reservationId: third });
  await assert.rejects(ask(), (error: { code?: string; retryAfterSeconds?: number }) => error.code === "budget_exceeded" && error.retryAfterSeconds! > 0);
  assert.deepEqual(await s.sponsor.sponsorPromote({ ...s.request, intent: "promote", reservationId: first }), paid);
  assert.equal((await s.reservations()).length, 2);
  await s.execute(second);
  assert.equal((await ask()).reservation_id, third);
});

test("a bridge transfer still records its one budget attempt, which must name its claim", { skip: !url }, async () => {
  await using s = await open();
  const bridge = (reservationId: string) =>
    s.sponsor.sponsorBridgeOut({ ...s.request, intent: "bridge_out", reservationId, validBeforeMs: CLOCK.getTime() + 60_000 });
  await assert.rejects(bridge(randomUUID()), { code: "23503" });
  assert.deepEqual(await s.reservations(), []);

  const [account, id] = [randomUUID(), randomUUID()];
  await s.web.query("INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES ($1, $2, 'bridger')", [account, DID]);
  await s.web.query(
    `INSERT INTO social_bridge_withdraw_claims (account_id, idempotency_key, request_hash, withdrawal_id, owner_token, lease_until_ms, flow, bridge_details)
     VALUES ($1, $2, $3, $4, $5, $6, 'mayan', '{}')`,
    [account, randomUUID(), "a".repeat(64), id, randomUUID(), CLOCK.getTime()],
  );
  const answer = await bridge(id);
  assert.deepEqual(await bridge(id), answer);
  assert.deepEqual(await s.attempts(), [{ id, state: "completed" }]);
  assert.deepEqual(s.limits.calls, ["mayan_bridge_out_account_daily", "mayan_bridge_out_global_daily"]);
});
