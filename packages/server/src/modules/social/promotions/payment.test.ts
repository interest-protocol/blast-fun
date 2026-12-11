import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { COIN_SOURCES, kindOf, SENDER } from "../../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import { PROMOTION_DEFAULT_PRICE_MIST, promotionOrderRequest } from "@blast/core/modules/social/contracts/promotions.ts";
import { SPONSOR_RESERVATION_STATES } from "@blast/server/modules/sponsor/reservations.ts";

import { recordedPayment } from "./orders.ts";
import { promotionPayment } from "./payment.ts";

const TREASURY = normalizeSuiAddress("0xb1a57");
const COIN_KEY = `0x${"ab".repeat(32)}`;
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
  // The order request carries one field. Anything else is refused, so nobody
  // can add a client-supplied price, treasury or spot without this failing.
  assert.deepEqual(Object.keys(promotionOrderRequest.shape), ["coin_key"]);
  for (const extra of ["amount_mist", "price_mist", "treasury", "hours", "spot", "digest", "paid"]) {
    const parsed = promotionOrderRequest.safeParse({ coin_key: COIN_KEY, [extra]: "1" });
    assert.equal(parsed.success, false, `${extra} must be refused`);
  }
  assert.equal(promotionOrderRequest.safeParse({ coin_key: COIN_KEY }).success, true);
});
