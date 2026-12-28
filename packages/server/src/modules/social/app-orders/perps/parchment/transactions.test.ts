import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";

import { tradeEnd } from "@blast/core/modules/sponsor/app-contracts.ts";

import { MARKETS, PACKAGES } from "./contracts.ts";
import { openTransaction } from "./transactions.ts";
import { makeSamples } from "../../../../../../test/fixtures/modules/social/app-samples/parchment/make.ts";

const samples = await makeSamples();
const endOf = (bytes: string) => tradeEnd(bcs.TransactionData.fromBase64(bytes).V1!.kind, 1);
/** Without the three calls of the end, which every good sample must have. */
const commandsOf = (bytes: string) => {
  const end = endOf(bytes);
  assert.ok(end);
  return Transaction.from(bytes).getData().commands.slice(0, end.rest.commands.length);
};
const calls = (bytes: string) => commandsOf(bytes).map((command) => (command.MoveCall ? `${command.MoveCall.module}::${command.MoveCall.function}` : command.$kind));

test("each transaction makes exactly these calls, in this order", () => {
  const made = Object.fromEntries(Object.entries(samples).map(([name, { good }]) => [name, calls(good[0]!.to_approve.bytes)]));
  assert.deepEqual(made, {
    "sui-parchment-open-first": ["SplitCoins", "exchange::new_account", "exchange::deposit", "order::assert_exec_fee_at_most", "coin::zero", "order::request_open", "exchange::share_account"],
    "sui-parchment-open": ["SplitCoins", "exchange::deposit", "order::assert_exec_fee_at_most", "coin::zero", "order::request_open"],
    "sui-parchment-close": ["order::assert_exec_fee_at_most", "coin::zero", "order::request_close"],
    "sui-parchment-close-part": ["order::assert_exec_fee_at_most", "coin::zero", "order::request_close_partial"],
    "sui-parchment-cancel": ["order::cancel"],
    "sui-parchment-withdraw": ["exchange::withdraw", "TransferObjects"],
  });
  for (const { good } of Object.values(samples)) {
    const packages = commandsOf(good[0]!.to_approve.bytes).flatMap((command) => (command.MoveCall && command.MoveCall.module !== "coin" ? [command.MoveCall.package] : []));
    assert.ok(packages.every((id) => id === PACKAGES.core || id === PACKAGES.trade));
  }
});

test("a transaction that makes an account holds the steps of its trade and nothing else", async () => {
  const deposits = [
    ["SplitCoins"],
    ["coin::redeem_funds", "SplitCoins", "coin::send_funds"],
    ["coin::redeem_funds", "MergeCoins", "SplitCoins", "coin::send_funds"],
    ["SplitCoins", "coin::destroy_zero"],
  ];
  const trade = ["order::assert_exec_fee_at_most", "coin::zero", "order::request_open", "exchange::share_account"];
  assert.deepEqual(samples["sui-parchment-open-first"].good.map(({ to_approve }) => calls(to_approve.bytes)), deposits.map((deposit) => [...deposit, "exchange::new_account", "exchange::deposit", ...trade]));

  const builder = { id: 7, feeBps: 100 };
  const open = { market: MARKETS[0]!, isLong: true, leverage: 100n, marginAtoms: 19_995_000n, depositAtoms: 20_000_000n, execFeeAtoms: 5_000n, builder };
  const withFee = openTransaction(`0x${"a7".repeat(32)}`, PACKAGES, null, open, true).getData().commands.flatMap(({ MoveCall }) => (MoveCall ? [`${MoveCall.module}::${MoveCall.function}`] : []));
  assert.deepEqual(withFee, ["exchange::new_account", "exchange::deposit", "builder::approve_builder", ...trade]);
});

test("every sample ends by Sui's clock, except the changed ones about the end", () => {
  const endsAt = 1_798_410_150_000;
  for (const { good, refuse } of Object.values(samples)) {
    for (const { to_approve } of good) assert.equal(endOf(to_approve.bytes)?.endMs, endsAt);
    const wrong = refuse.filter(({ to_approve }) => endOf(to_approve.bytes)?.endMs !== endsAt);
    assert.deepEqual(wrong.map(({ name }) => name), refuse.filter(({ check }) => check === "end").map(({ name }) => name));
    assert.equal(wrong.length, 5);
  }
});

test("the phone's sample files are what the server builds, and every changed one is another transaction", () => {
  for (const [name, made] of Object.entries(samples)) {
    assert.deepEqual(JSON.parse(readFileSync(new URL(`../../../../../../test/fixtures/modules/social/app-samples/parchment/${name}.json`, import.meta.url), "utf8")), made, `${name}: run the fixture's make.ts`);
    const digests = [...made.good, ...made.refuse].map(({ to_approve }) => to_approve.digest);
    assert.equal(new Set(digests).size, digests.length, name);
  }
});
