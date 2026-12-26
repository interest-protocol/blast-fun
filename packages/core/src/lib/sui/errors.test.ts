import assert from "node:assert/strict";
import test from "node:test";

import { SimulationError, TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import { nameSuiError, nodeLacksObject, shortOfOwnCoin } from "@blast/core/lib/sui/errors.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
const USDC = "0x00000000000000000000000000000000000000000000000000000000000000dc::usdc::USDC";
const OWNER = `0x${"1".padStart(64, "0")}`;

/** The SDK's own wording, as `@mysten/sui` 3.0.1 raises it. */
const shortfall = () =>
  new Error(`Insufficient balance of ${SUI} for owner ${OWNER}. Required: 100000000000, Available: 0`);

test("every Sui SDK failure that can reach a log is named, so none of them logs as \"Error\"", () => {
  const unnamed: readonly Error[] = [
    shortfall(),
    new Error("Insufficient address balance for existing withdrawals. Required: 5, Available: 1"),
    new Error("No valid gas coins found for the transaction."),
    new Error("Could not resolve gas payment: a gas owner or sender must be set to fetch balance and coins."),
    new Error("The following input objects are invalid: Object 0xabc not found"),
    new Error("Failed to fetch object: Object 0xabc not found"),
    new TransactionError("notFound", DIGEST),
    new SimulationError("Transaction resolution failed: insufficient SUI balance"),
  ];

  // Without naming, errorLabel reports the SDK's unset default for all of them.
  for (const error of unnamed) assert.equal(errorLabel(error), "Error", error.message);

  const labels = unnamed.map((error) => errorLabel(nameSuiError(error)));
  assert.deepEqual(labels, [
    "SuiInsufficientBalance",
    "SuiInsufficientBalance",
    "SuiNoGasCoins",
    "SuiNoGasCoins",
    "SuiInputObjectUnavailable",
    "SuiInputObjectUnavailable",
    "SuiTransactionNotFound",
    "SuiSimulationError",
  ]);
  for (const label of labels) assert.doesNotMatch(label, /^Error$/);
});

test("a node that lacks an object a transaction takes is told apart from every other refusal", () => {
  // As mainnet answered on 2026-12-25: a build passes the words on in a SimulationError, a dry run of finished bytes rejects with the RpcError itself.
  const lacking = [
    "Object 0x07c not found",
    "provided version doesn't match for object 0x07c, provided: 1132306241 actual: 0x43315401",
    "Error checking transaction input objects: Could not find the referenced object 0x07c at version Some(SequenceNumber(1164720726))",
    "Error checking transaction input objects: Transaction needs to be rebuilt because object 0x07c version 0x451fef15 (4vJ9) is unavailable for consumption, current version: 0x451fef16",
  ];
  for (const words of lacking) {
    const answer = Object.assign(new Error(words), { name: "RpcError", code: "NOT_FOUND" });
    const build = new SimulationError(words, { cause: answer });
    assert.deepEqual([nodeLacksObject(answer), nodeLacksObject(build), errorLabel(nameSuiError(build))], [true, true, "SuiInputObjectUnavailable"], words);
  }
  for (const other of [shortfall(), new SimulationError("fetch failed"), new TransactionError("notFound", DIGEST), "Object 0x07c not found"]) {
    assert.equal(nodeLacksObject(other), false);
  }
});

test("naming reaches a wrapped cause, keeps a name or code the error already has, and never replaces the failure", () => {
  const cause = shortfall();
  const wrapper = new Error("launching failed", { cause });
  assert.equal(nameSuiError(wrapper), wrapper);
  assert.equal(cause.name, "SuiInsufficientBalance");

  // An error that names itself is left alone, whatever its message says.
  const named = Object.assign(new Error("Insufficient balance of X for owner Y"), { name: "LaunchStepError" });
  assert.equal(errorLabel(nameSuiError(named)), "LaunchStepError");
  const coded = Object.assign(new Error("No valid gas coins found for the transaction."), { code: "ECONNRESET" });
  assert.equal(errorLabel(nameSuiError(coded)), "ECONNRESET");

  // A message the SDK does not raise, and a non-error, pass through untouched.
  const other = new Error("something else entirely");
  assert.equal(errorLabel(nameSuiError(other)), "Error");
  assert.equal(nameSuiError("not an error"), "not an error");
  assert.equal(nameSuiError(null), null);

  // A cause chain that points at itself must not hang.
  const loop: Error & { cause?: unknown } = new Error("Failed to fetch object: Object 0xabc not found");
  loop.cause = loop;
  assert.equal(nameSuiError(loop).name, "SuiInputObjectUnavailable");
});

test("only a wallet short of its own coins is the creator's to fix, and the short coin is named", () => {
  assert.deepEqual(shortOfOwnCoin(shortfall()), { coinType: SUI, owner: OWNER, available: 0n });
  assert.deepEqual(shortOfOwnCoin(new Error("launching failed", { cause: shortfall() })), { coinType: SUI, owner: OWNER, available: 0n });

  // What the wallet does hold, for a caller naming which amount it fell short of.
  assert.deepEqual(shortOfOwnCoin(new Error(`Insufficient balance of ${SUI} for owner ${OWNER}. Required: 100, Available: 40`)), { coinType: SUI, owner: OWNER, available: 40n });
  // A wording with no figures leaves the caller to its own needs, not a guess.
  assert.deepEqual(shortOfOwnCoin(new Error(`Insufficient balance of ${SUI} for owner ${OWNER}.`)), { coinType: SUI, owner: OWNER, available: null });

  // The withdrawal wording names no coin, so no caller may assume one from it.
  assert.deepEqual(shortOfOwnCoin(new Error("Insufficient address balance for existing withdrawals. Required: 5, Available: 1")), { coinType: null, owner: null, available: null });

  // Gas, an unreachable object, a refused simulation and an outage are not.
  assert.equal(shortOfOwnCoin(new Error("No valid gas coins found for the transaction.")), null);
  assert.equal(shortOfOwnCoin(new Error("Failed to fetch object: Object 0xabc not found")), null);
  assert.equal(shortOfOwnCoin(new SimulationError("Transaction resolution failed: Unknown error")), null);
  assert.equal(shortOfOwnCoin(new TransactionError("notFound", DIGEST)), null);
  assert.equal(shortOfOwnCoin(new Error("fullnode unavailable")), null);
  assert.equal(shortOfOwnCoin(undefined), null);
});

test("the SDK's own resolver refuses a wallet short of the coin a first buy is made in", async () => {
  // The intent a launch's first buy is built from: the creator's own coins, not
  // the gas coin, which is how the sponsored step pays (`chain.ts`).
  const transaction = new Transaction();
  transaction.setSender(OWNER);
  transaction.add(coinWithBalance({ type: USDC, balance: 1_000_000n, useGasCoin: false }));

  const empty = {
    core: {
      getBalance: async () => ({ balance: { balance: "0", addressBalance: "0", coinBalance: "0" } }),
      listCoins: async () => ({ objects: [], hasNextPage: false, cursor: null }),
    },
  } as unknown as ClientWithCoreApi;
  const refusal: unknown = await transaction.build({ client: empty, onlyTransactionKind: true }).then(() => null, (error: unknown) => error);

  // This is the production failure, raised by the SDK itself: unnamed, uncoded,
  // and recognised by the coin it names.
  assert.ok(refusal instanceof Error, String(refusal));
  assert.equal(errorLabel(refusal), "Error");
  assert.deepEqual(shortOfOwnCoin(refusal), { coinType: USDC, owner: OWNER, available: 0n });
  assert.equal(errorLabel(refusal), "SuiInsufficientBalance");
});
