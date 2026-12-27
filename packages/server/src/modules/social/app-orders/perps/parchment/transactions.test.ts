import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Transaction } from "@mysten/sui/transactions";

import { MARKETS, PACKAGES } from "./contracts.ts";
import { openTransaction } from "./transactions.ts";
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

test("a transaction that makes an account holds the steps of its trade and nothing else", () => {
  const steps = (builder: { id: number; feeBps: number } | null) => {
    const open = { market: MARKETS[0]!, isLong: true, leverage: 100n, marginAtoms: 19_995_000n, depositAtoms: 20_000_000n, execFeeAtoms: 5_000n, builder };
    const { commands } = openTransaction(`0x${"a7".repeat(32)}`, PACKAGES, null, open, builder !== null).getData();
    return commands.map((command) => (command.MoveCall ? `${command.MoveCall.package}::${command.MoveCall.module}::${command.MoveCall.function}` : command.$kind));
  };
  const { core, trade } = PACKAGES;
  const [made, asked] = [
    ["$Intent", `${core}::exchange::new_account`, `${core}::exchange::deposit`],
    [`${trade}::order::assert_exec_fee_at_most`, `0x${"2".padStart(64, "0")}::coin::zero`, `${trade}::order::request_open`, `${core}::exchange::share_account`],
  ];
  // The intent becomes the split of the person's USDC when the transaction is built.
  assert.deepEqual(steps(null), [...made, ...asked]);
  assert.deepEqual(steps({ id: 7, feeBps: 100 }), [...made, `${trade}::builder::approve_builder`, ...asked]);
});

test("the phone's sample files are what the server builds, and every changed one is another transaction", () => {
  for (const [name, made] of Object.entries(samples)) {
    assert.deepEqual(JSON.parse(readFileSync(new URL(`../../../../../../test/fixtures/modules/social/app-samples/parchment/${name}.json`, import.meta.url), "utf8")), made, `${name}: run the fixture's make.ts`);
    const digests = [...made.good, ...made.refuse].map(({ to_approve }) => to_approve.digest);
    assert.equal(new Set(digests).size, digests.length, name);
  }
});
