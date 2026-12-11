import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { COIN_SOURCES, kindOf, SENDER } from "../../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import { PROMOTION_DEFAULT_PRICE_MIST } from "@blast/core/modules/social/contracts/promotions.ts";

import { promotionPayment } from "./payment.ts";

const TREASURY = normalizeSuiAddress("0xb1a57");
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
