import assert from "node:assert/strict";
import test from "node:test";

import { SimulationError, TransactionError } from "@mysten/sui/client";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import { nameSuiError, shortOfOwnCoins } from "@blast/core/lib/sui/errors.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

/** The SDK's own wording, as `@mysten/sui` 3.0.1 raises it. */
const shortfall = () =>
  new Error("Insufficient balance of 0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI for owner 0x1. Required: 100000000000, Available: 0");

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

test("only a wallet short of its own coins is the creator's to fix", () => {
  assert.equal(shortOfOwnCoins(shortfall()), true);
  assert.equal(shortOfOwnCoins(new Error("launching failed", { cause: shortfall() })), true);

  // Gas, an unreachable object, a refused simulation and an outage are not.
  assert.equal(shortOfOwnCoins(new Error("No valid gas coins found for the transaction.")), false);
  assert.equal(shortOfOwnCoins(new Error("Failed to fetch object: Object 0xabc not found")), false);
  assert.equal(shortOfOwnCoins(new SimulationError("Transaction resolution failed: Unknown error")), false);
  assert.equal(shortOfOwnCoins(new TransactionError("notFound", DIGEST)), false);
  assert.equal(shortOfOwnCoins(new Error("fullnode unavailable")), false);
  assert.equal(shortOfOwnCoins(undefined), false);
});
