import assert from "node:assert/strict";
import test from "node:test";

import { AbiCoder, dataSlice, id } from "ethers";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { donation, dispatch, settle, returnToSui, seedPosition } from "./transactions.ts";

const TARGET = 325n;
const address = (n: number) => "0x" + String(n).repeat(40);
const sui = (n: number) => "0x" + String(n).repeat(64);
const binding = {
  payment: { type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 },
  budget: { minimum: 10n, liquidity: 200n, trading: 100n, serviceFee: 25n },
  registryId: sui(6), worker: sui(7), verifier: sui(8), treasury: sui(9), quoteToken: address(9),
  launchId: sui(1), packageId: sui(2), campaignId: sui(3), vaultId: sui(4), meme: sui(5) + "::coin::COIN" };
const abi = AbiCoder.defaultAbiCoder();

test("donation PTB spends native USDC and calls only the pinned campaign", () => {
  const tx = donation(binding, TARGET - 1n, 1n).getData();
  const [payment, action] = tx.commands;
  assert.equal(payment?.$Intent?.data.type, USDC_COIN_TYPE);
  assert.equal(BigInt(String(payment?.$Intent?.data.balance)), 1n);
  assert.equal(action?.MoveCall?.package, binding.packageId);
  assert.equal(action?.MoveCall?.module, "blast_expansion");
  assert.equal(action?.MoveCall?.function, "donate");
  assert.deepEqual(action?.MoveCall?.typeArguments, [binding.meme, USDC_COIN_TYPE]);
  assert.equal(tx.inputs[0]?.UnresolvedObject?.objectId, binding.campaignId);
  assert.throws(() => donation(binding, TARGET - 1n, 2n));
});

test("use the bound payment type and separate worker and verifier signers", () => {
  const pilot = { ...binding, payment: { type: sui(9) + "::eth::ETH", symbol: "ETH", decimals: 8 } };
  assert.equal(donation(pilot, 0n, 10n).getData().commands[0]?.$Intent?.data.type, pilot.payment.type);
  const workerCap = "0x" + "a".repeat(64);
  const verifierCap = "0x" + "b".repeat(64);
  const sent = dispatch(pilot, workerCap).getData();
  assert.deepEqual(sent.inputs.map((input) => input.UnresolvedObject?.objectId), [binding.campaignId, workerCap]);
  assert.deepEqual(sent.commands[0]?.MoveCall?.arguments.map((arg) => arg.$kind === "Input" ? arg.Input : null), [0, 1]);
  assert.equal(sent.sender, binding.worker);
  assert.equal(sent.commands[0]?.MoveCall?.function, "dispatch");
  assert.deepEqual(sent.commands[0]?.MoveCall?.typeArguments, [binding.meme, pilot.payment.type]);
  const paid = settle(pilot, verifierCap, address(1), address(2), new Uint8Array(32).fill(1)).getData();
  assert.equal(paid.sender, binding.verifier);
  assert.equal(paid.commands[0]?.MoveCall?.function, "settle");
  assert.deepEqual(paid.inputs.slice(0, 3).map((input) => input.UnresolvedObject?.objectId),
    [binding.campaignId, verifierCap, binding.registryId]);
  assert.deepEqual(paid.commands[0]?.MoveCall?.arguments.map((arg) => arg.$kind === "Input" ? arg.Input : null), [0, 1, 2, 3, 4, 5]);
  assert.throws(() => settle(pilot, verifierCap, address(1), address(2), new Uint8Array(32)));
});

test("return transfer encodes Wormhole Sui, preserves all recipient bytes and rejects dust", () => {
  const route = { token: address(1), manager: address(2), decimals: 9, suiDecimals: 9 };
  const [approval, transfer] = returnToSui(route, sui(3), 500n, 2n);
  assert.equal(approval!.to, route.token);
  assert.equal(transfer!.to, route.manager);
  assert.equal(transfer!.chainId, 4663);
  assert.equal(transfer!.value, 2n);
  assert.equal(dataSlice(transfer!.data, 0, 4), id("transfer(uint256,uint16,bytes32)").slice(0, 10));
  assert.deepEqual([...abi.decode(["uint256", "uint16", "bytes32"], dataSlice(transfer!.data, 4))], [500n, 21n, sui(3)]);
  assert.throws(() => returnToSui(route, sui(3), 501n, 2n));
  assert.throws(() => returnToSui(route, sui(3), 18_446_744_073_709_551_620n, 2n));
  assert.throws(() => returnToSui({ ...route, suiDecimals: 8 }, sui(3), 500n, 2n));
  assert.throws(() => returnToSui(route, sui(0), 500n, 2n));
});

test("the position goes directly to permanent custody in sorted token order", () => {
  const seed = { token: address(2), weth: address(1), positionManager: address(3), locker: address(4),
    tokenAtoms: 4000n, wethWei: 1000n, sqrtPriceX96: 2n << 96n, deadlineSeconds: 101 };
  const calls = seedPosition(seed, 100);
  const [inner] = abi.decode(["bytes[]"], dataSlice(calls[2]!.data, 4));
  const types = ["address", "address", "uint24", "int24", "int24", "uint256", "uint256", "uint256", "uint256", "address", "uint256"];
  assert.deepEqual([...abi.decode(types, dataSlice(inner[1], 4))], [
    seed.weth, seed.token, 10000n, -887200n, 887200n, 1000n, 4000n, 990n, 3960n, seed.locker, 101n,
  ]);
  assert.deepEqual(calls.map((call) => call.to), [seed.weth, seed.token, seed.positionManager, seed.weth, seed.token]);
  assert.throws(() => seedPosition(seed, 101));
  assert.throws(() => seedPosition({ ...seed, sqrtPriceX96: 1n }, 100));
  assert.throws(() => seedPosition({ ...seed, sqrtPriceX96: 1461446703485210103287273052203988822378723970342n }, 100));
});
