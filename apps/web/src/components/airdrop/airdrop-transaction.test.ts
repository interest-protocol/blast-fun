import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { Transaction } from "@mysten/sui/transactions";

import { airdropBatchTransaction, estimatedGas, gasToSetAside, lastValidEpoch, runsInParallel } from "./airdrop-transaction.ts";

const SENDER = `0x${"5".repeat(64)}`;
const PIP = `0x${"7".repeat(64)}::pip::PIP`;
const to = (n: number) => `0x${String(n).repeat(64)}`;

/** Resolves the batch from address balances, as a funded later batch does. */
async function resolved(tx: Transaction) {
  tx.setGasPrice(1_000);
  tx.setGasBudget(10_000_000);
  tx.setGasPayment([]);
  tx.setExpiration({ ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S", nonce: 7 } });
  return Transaction.from(await tx.build({ assumeSufficientAddressBalances: true })).getData();
}

function sends(data: Awaited<ReturnType<typeof resolved>>) {
  return data.commands.filter((command) => command.MoveCall?.function === "send_funds" && command.MoveCall.module === "coin");
}

test("a batch deposits each amount to its wallet's address balance from one split", async () => {
  const data = await resolved(airdropBatchTransaction({ sender: SENDER, coinType: PIP, recipients: [{ address: to(1), atoms: 5n }, { address: to(2), atoms: 7n }] }));
  const splits = data.commands.filter((command) => command.SplitCoins);
  assert.equal(splits.length, 1, "every amount comes out of one split");
  assert.equal(splits[0]!.SplitCoins!.amounts.length, 2);
  // Two recipients, then the split's empty remainder back to the sender.
  assert.equal(sends(data).length, 3);
  assert.equal(runsInParallel(data), true, "address-balance gas and no owned object");
  assert.equal(lastValidEpoch(data), 901n);
});

test("the first batch sets aside the coin and SUI for the rest in the sender's own address balance", async () => {
  const data = await resolved(airdropBatchTransaction({ sender: SENDER, coinType: PIP, recipients: [{ address: to(1), atoms: 5n }], setAside: { coinAtoms: 40n, gasAtoms: 3_000n } }));
  const amounts = data.commands.flatMap((command) => command.SplitCoins ? [command.SplitCoins.amounts.length] : []);
  assert.deepEqual(amounts.sort(), [1, 2], "PIP splits the recipient and the set-aside; SUI splits the gas");
  const withdrawals = data.inputs.filter((input) => input.$kind === "FundsWithdrawal").map((input) => input.FundsWithdrawal!.typeArg.Balance);
  assert.deepEqual(withdrawals.sort(), [PIP, SUI_COIN_TYPE].sort());
});

test("a SUI airdrop sets aside coin and gas as one deposit", async () => {
  const data = await resolved(airdropBatchTransaction({ sender: SENDER, coinType: "0x2::sui::SUI", recipients: [{ address: to(1), atoms: 5n }], setAside: { coinAtoms: 40n, gasAtoms: 3n } }));
  const splits = data.commands.filter((command) => command.SplitCoins);
  assert.equal(splits.length, 1);
  assert.equal(splits[0]!.SplitCoins!.amounts.length, 2);
});

test("a batch that names a coin object or pays gas with coins does not run beside others", async () => {
  const tx = airdropBatchTransaction({ sender: SENDER, coinType: PIP, recipients: [{ address: to(1), atoms: 5n }] });
  const data = await resolved(tx);
  assert.equal(runsInParallel({ ...data, gasData: { ...data.gasData, payment: [{ objectId: to(9), version: "1", digest: "11111111111111111111111111111111" }] } }), false);
});

test("gas: each later transaction gets a whole measured budget and half again; the estimate is one budget per transaction", () => {
  assert.equal(gasToSetAside(1_000_000n, 2), 3_000_000n);
  assert.equal(gasToSetAside(1_000_000n, 1), 1_500_000n, "a short last batch still gets a whole budget");
  assert.equal(gasToSetAside(1_000_000n, 0), 0n);
  assert.equal(estimatedGas(1_000_000n, 3), 3_000_000n);
});
