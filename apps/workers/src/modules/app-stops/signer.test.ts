import assert from "node:assert/strict";
import { test } from "node:test";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { Transaction } from "@mysten/sui/transactions";

import { runStopTransaction, type StopRun } from "@blast/core/modules/perps/aftermath/run-stop.ts";

import { payFromAddressBalance } from "../worker-runtime/address-balance.ts";
import { loadStopSigner, STOP_SIGNER_KEY } from "./signer.ts";

const key = Ed25519Keypair.generate();
const id = (byte: string) => `0x${byte.repeat(32)}`;
const ref = (byte: string) => ({ objectId: id(byte), initialSharedVersion: "7" });
const CHAIN = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
const BUDGET = 50_000_000n;
const stop: StopRun = {
  market: { clearingHouse: ref("a9"), price: ref("b1") }, account: ref("ac"), ticketId: id("71"),
  stop: { executor: key.toSuiAddress(), market: id("a9"), direction: "long", stopLoss: 9n, takeProfit: null, expiresAtMs: 5n, salt: new Uint8Array(16).fill(5), fee: { integratorId: 9, fee: 500_000 } },
};
const signer = loadStopSigner({ [STOP_SIGNER_KEY]: key.getSecretKey() }, BUDGET);

function bytesOf(run: StopRun, { gasBudgetMist = BUDGET, change = () => undefined }: Readonly<{ gasBudgetMist?: bigint; change?: (tx: Transaction) => void }> = {}) {
  const tx = runStopTransaction(run);
  change(tx);
  payFromAddressBalance(tx, { sender: key.toSuiAddress(), gasBudgetMist, referenceGasPrice: 500n, epoch: "9", chain: CHAIN });
  return tx.build();
}

test("the key signs the stop it was asked for", async () => {
  const { digest, signature } = await signer.sign(await bytesOf(stop), stop, CHAIN);
  assert.ok(digest && signature);
});

test("the key signs nothing else", async () => {
  const other = (change: Partial<StopRun["stop"]>) => ({ ...stop, stop: { ...stop.stop, ...change } });
  const refused: [string, Uint8Array, string?][] = [
    ["another account", await bytesOf({ ...stop, account: ref("ad") })],
    ["another ticket", await bytesOf({ ...stop, ticketId: id("72") })],
    ["another price", await bytesOf(other({ stopLoss: 10n }))],
    ["a higher fee for Blast", await bytesOf(other({ fee: { integratorId: 9, fee: 600_000 } }))],
    ["a fee for someone else", await bytesOf(other({ fee: { integratorId: 10, fee: 500_000 } }))],
    ["a further call", await bytesOf(stop, { change: (tx) => { tx.moveCall({ target: "0x2::clock::timestamp_ms", arguments: [tx.object.clock()] }); } })],
    ["the SUI to someone else", await bytesOf(stop, { change: (tx) => { tx.transferObjects([tx.splitCoins(tx.gas, [1n])], id("66")); } })],
    ["a higher fee", await bytesOf(stop, { gasBudgetMist: BUDGET + 1n })],
    ["another chain", await bytesOf(stop), "GAFpCCcRmFKUbtgTTr1Wbr4nF4BX2sEQnGQBAWvGGmZr"],
  ];
  for (const [name, bytes, chain = CHAIN] of refused) await assert.rejects(signer.sign(bytes, stop, chain), { name: "SignerRefusal" }, name);
  await assert.rejects(signer.sign(await bytesOf(stop), other({ executor: id("66") }), CHAIN), { name: "SignerRefusal" });
});

test("the process holds no other key", () => {
  assert.throws(() => loadStopSigner({ [STOP_SIGNER_KEY]: key.getSecretKey(), BLAST_WORKER_SIGNER_KEY: "x" }, BUDGET), /BLAST_WORKER_SIGNER_KEY/);
});
