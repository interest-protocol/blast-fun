import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { COIN_SOURCES, kindOf, SENDER } from "../../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import { PROMOTION_DEFAULT_PRICE_MIST, promotionOrderRequest } from "@blast/core/modules/social/contracts/promotions.ts";
import { SPONSOR_RESERVATION_STATES, type SponsorReservationState } from "@blast/server/modules/sponsor/reservations.ts";
import type { SponsorExecutionOutcome } from "@blast/server/modules/sponsor/executions.ts";
import type { PromotionState } from "@blast/core/modules/social/contracts/promotions.ts";

import { lapsedPaymentPending, owedAction, recordedPayment, settleVerdict } from "./orders.ts";
import { promotionPayment, shortOfSui } from "./payment.ts";

const TREASURY = normalizeSuiAddress("0xb1a57");
const COIN_KEY = `0x${"ab".repeat(32)}`;
const BUYER = `0x${"cd".repeat(32)}`;
const payment = () => promotionPayment({ buyer: SENDER, treasury: TREASURY, amountMist: PROMOTION_DEFAULT_PRICE_MIST });

test("the gas pool accepts a promotion's payment however the buyer holds its SUI", async () => {
  for (const source of COIN_SOURCES) {
    const kind = await kindOf(payment(), { source, amount: PROMOTION_DEFAULT_PRICE_MIST, sender: SENDER });
    assert.deepEqual(
      evaluateWithdrawPolicy({ kind, sender: SENDER }),
      { allowed: true },
      `a buyer paying from ${source}`,
    );
  }
});

test("the payment moves the price to the treasury and nowhere else", async () => {
  const kind = await kindOf(payment(), { amount: PROMOTION_DEFAULT_PRICE_MIST, sender: SENDER });
  const commands = kind.ProgrammableTransaction?.commands ?? [];
  const transfers = commands.filter((command) => command.TransferObjects);
  assert.equal(transfers.length, 1, "one transfer, so there is no second recipient");

  const splits = commands.filter((command) => command.SplitCoins);
  assert.equal(splits.length, 1, "one split: exactly the price leaves the buyer's coins");
  const amounts = splits[0]!.SplitCoins!.amounts.map((amount) => {
    const input = amount.$kind === "Input" ? kind.ProgrammableTransaction?.inputs[amount.Input] : undefined;
    return input?.Pure ? Buffer.from(input.Pure.bytes, "base64").readBigUInt64LE(0) : null;
  });
  assert.deepEqual(amounts, [PROMOTION_DEFAULT_PRICE_MIST]);

  const recipient = transfers[0]!.TransferObjects!.address;
  const input = recipient.$kind === "Input" ? kind.ProgrammableTransaction?.inputs[recipient.Input] : undefined;
  assert.equal(input?.Pure && `0x${Buffer.from(input.Pure.bytes, "base64").toString("hex")}`, TREASURY);
});

test("the payment never touches the gas coin, which the gas pool owns", async () => {
  const kind = await kindOf(payment(), { amount: PROMOTION_DEFAULT_PRICE_MIST, sender: SENDER });
  const commands = kind.ProgrammableTransaction?.commands ?? [];
  const gasCoin = commands.some((command) =>
    [...(command.SplitCoins ? [command.SplitCoins.coin] : []), ...(command.MergeCoins ? [command.MergeCoins.destination] : [])]
      .some((argument) => argument.$kind === "GasCoin"));
  assert.equal(gasCoin, false);
});

test("a reservation's own row decides whether the day is owed, for every state it can be in", () => {
  const paid = { status: "success", gasUsed: 1n } as const;
  const failed = { status: "failure", gasUsed: 1n } as const;
  // Every state the gas pool can record, so a new one cannot slip in as "paid".
  const verdicts = SPONSOR_RESERVATION_STATES.map((state) =>
    [state, recordedPayment({ state, outcome: state === "executed" || state === "failed_execution" ? paid : null })] as const);
  assert.deepEqual(verdicts, [
    ["reserving", "lost"],
    ["reservation_failed", "lost"],
    ["reserved", "lost"],
    ["submitted", "unknown"],
    ["executed", "paid"],
    ["failed_execution", "lost"],
    ["unconfirmed", "unknown"],
    ["expired", "lost"],
  ]);
  // The gas pool's execute route settles a reservation itself, so a paid
  // promotion normally arrives already executed: it must not need a second
  // fullnode answer, and a failed execution must never pay out a day.
  assert.equal(recordedPayment({ state: "executed", outcome: failed }), "lost");
  assert.equal(recordedPayment({ state: "executed", outcome: null }), "lost");
  assert.equal(recordedPayment({ state: "failed_execution", outcome: failed }), "lost");
  // A transaction that did not execute moved no SUI, so no day is owed even if
  // an outcome row somehow says success.
  assert.equal(recordedPayment({ state: "failed_execution", outcome: paid }), "lost");
});

test("the browser cannot name the amount, the recipient or the fact of payment", () => {
  // The order request names the coin and the end the buyer was shown. Anything
  // else is refused, so nobody can add a client-supplied price, treasury or spot
  // without this failing.
  assert.deepEqual(Object.keys(promotionOrderRequest.shape), ["coin_key", "ends_at_ms"]);
  for (const extra of ["amount_mist", "price_mist", "treasury", "hours", "spot", "digest", "paid"]) {
    const parsed = promotionOrderRequest.safeParse({ coin_key: COIN_KEY, ends_at_ms: null, [extra]: "1" });
    assert.equal(parsed.success, false, `${extra} must be refused`);
  }
  assert.equal(promotionOrderRequest.safeParse({ coin_key: COIN_KEY, ends_at_ms: null }).success, true);
});

test("what a settle request should do, for every order and payment it can meet", () => {
  const paid = { status: "success", gasUsed: 1n } as const;
  const order = (state: PromotionState, buyer = BUYER) => ({ buyer, state });
  const reservation = (state: SponsorReservationState, outcome: SponsorExecutionOutcome | null = null) =>
    ({ intent: "promote", state, outcome });

  // Nobody else's order, and nothing that is not ours, is ever settled — and
  // both answer the same way, so neither reveals that the other exists.
  assert.equal(settleVerdict(null, BUYER, reservation("executed", paid)), "not_mine");
  assert.equal(settleVerdict(order("held", `0x${"99".repeat(32)}`), BUYER, reservation("executed", paid)), "not_mine");
  assert.equal(settleVerdict(order("held"), BUYER, null), "not_mine");
  assert.equal(settleVerdict(order("held"), BUYER, { ...reservation("executed", paid), intent: "withdraw" }), "not_mine");

  // A day that already exists is answered as it is, never written again.
  for (const state of ["paid", "ended", "pulled"] as const)
    assert.equal(settleVerdict(order(state), BUYER, reservation("executed", paid)), "done", state);

  // The money arrived: write the day. A lapsed hold is written too — this is
  // the case that would otherwise keep 25 SUI and give nothing back.
  assert.equal(settleVerdict(order("held"), BUYER, reservation("executed", paid)), "pay_out");
  assert.equal(settleVerdict(order("expired"), BUYER, reservation("executed", paid)), "pay_out");

  // Still in flight: only a fullnode can say.
  for (const state of ["submitted", "unconfirmed"] as const)
    assert.equal(settleVerdict(order("held"), BUYER, reservation(state)), "ask_chain", state);

  // Nothing will ever land on these, so nothing is owed.
  for (const state of ["reserving", "reservation_failed", "reserved", "expired", "failed_execution"] as const)
    assert.equal(settleVerdict(order("held"), BUYER, reservation(state)), "nothing_owed", state);
  assert.equal(settleVerdict(order("held"), BUYER, reservation("executed", { status: "failure", gasUsed: 1n })), "nothing_owed");
});

test("a wallet too short for the price is the buyer's to fix, not an outage", () => {
  // The SDK's own wording, from CoinWithBalance.mjs. It names the owner and
  // the balance, which is the second reason it becomes a refusal here rather
  // than travelling any further.
  const short = new Error(
    `Insufficient balance of 0x2::sui::SUI for owner 0x${"ab".repeat(32)}. Required: 25000000000, Available: 10`,
  );
  assert.equal(shortOfSui(short), true);
  assert.equal(shortOfSui(new Error("Insufficient address balance for existing withdrawals. Required: 1, Available: 0")), true);
  // Everything else is ours to answer for, and must not be dressed up as the
  // buyer's problem.
  for (const other of ["Gas pool unavailable", "fetch failed", "Sender must be set to resolve CoinWithBalance", ""]) {
    assert.equal(shortOfSui(new Error(other)), false, other);
  }
  assert.equal(shortOfSui("Insufficient balance of everything"), false, "a bare string is not an error we recognise");
});

/**
 * What the buy path does about a lapsed order of this buyer's for the coin they
 * are buying again. Every verdict, because the one that charges twice is
 * whichever one is missing: a payment that may still land must never let a
 * second order be sold.
 */
test("a lapsed order of your own decides whether anything is sold", () => {
  assert.equal(owedAction("pay_out"), "settle", "the money is here: revive the day, sell nothing");
  assert.equal(owedAction("ask_chain"), "settle", "the money may be here: ask, and never sell meanwhile");
  assert.equal(owedAction("done"), "show", "already a day: nothing to buy");
  assert.equal(owedAction("nothing_owed"), "sell", "no payment will land: a fresh order is right");
  assert.equal(owedAction("not_mine"), "sell", "somebody else's order cannot settle for this buyer");
});

test("a lapsed order stops a new sale until the chain says it was not paid", () => {
  const [minute, hour] = [60_000, 3_600_000];
  assert.equal(lapsedPaymentPending("paid", minute), false);
  assert.equal(lapsedPaymentPending("unpaid", minute), true, "it may still land");
  assert.equal(lapsedPaymentPending("unpaid", hour), false, "it never will, so the coin can be bought again");
  assert.equal(lapsedPaymentPending("unknown", minute), true);
  assert.equal(lapsedPaymentPending("unknown", hour), true, "a node that does not answer never sells a second time");
});
