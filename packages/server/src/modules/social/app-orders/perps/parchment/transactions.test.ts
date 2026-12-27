import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Transaction } from "@mysten/sui/transactions";

import { PACKAGES } from "./contracts.ts";
import { makeSamples } from "../../../../../../test/fixtures/modules/social/app-samples/parchment/make.ts";

const samples = await makeSamples();
const calls = (bytes: string) => Transaction.from(bytes).getData().commands.map((command) => (command.MoveCall ? `${command.MoveCall.module}::${command.MoveCall.function}` : command.$kind));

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
    const packages = Transaction.from(good[0]!.to_approve.bytes).getData().commands.flatMap((command) => (command.MoveCall && command.MoveCall.module !== "coin" ? [command.MoveCall.package] : []));
    assert.ok(packages.every((id) => id === PACKAGES.core || id === PACKAGES.trade));
  }
});

test("the phone's sample files are what the server builds, and every changed one is another transaction", () => {
  for (const [name, made] of Object.entries(samples)) {
    assert.deepEqual(JSON.parse(readFileSync(new URL(`../../../../../../test/fixtures/modules/social/app-samples/parchment/${name}.json`, import.meta.url), "utf8")), made, `${name}: run the fixture's make.ts`);
    const digests = [...made.good, ...made.refuse].map(({ to_approve }) => to_approve.digest);
    assert.equal(new Set(digests).size, digests.length, name);
  }
});
