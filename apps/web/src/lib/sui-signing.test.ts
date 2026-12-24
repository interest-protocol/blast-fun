import assert from "node:assert/strict";
import test from "node:test";
import { toBase64 } from "@mysten/sui/utils";

import { signExactly, type TransactionSigner } from "#web/components/social/sponsored-transaction.ts";
import { isWalletRejection, sponsoredWalletSigner, WalletChangedBytes } from "./sui-signing.ts";

const ADDRESS = `0x${"ca1".padEnd(64, "0")}`;
const SPONSOR_BYTES = new Uint8Array([1, 2, 3, 4]);

function wallet(answer: (bytes: Uint8Array) => Uint8Array): Extract<TransactionSigner, { fee: "wallet" }> {
  return { fee: "wallet", address: ADDRESS, signTransaction: async (bytes) => ({ bytes: toBase64(answer(bytes)), signature: "c2lnbmF0dXJl" }) };
}

test("a wallet session on Blast's gas signs exactly the sponsor's bytes, and refuses any it changed", async () => {
  const signer = sponsoredWalletSigner(wallet((bytes) => bytes));
  assert.equal(signer.fee, "sponsored");
  assert.deepEqual(await signExactly(signer, SPONSOR_BYTES), { status: "signed", signature: "c2lnbmF0dXJl" });

  // A wallet that rebuilt the transaction (its own gas, say): nothing signed may go out.
  const changed = await signExactly(sponsoredWalletSigner(wallet(() => new Uint8Array([9, 9]))), SPONSOR_BYTES);
  assert.equal(changed.status, "unsigned");
  assert.equal(changed.status === "unsigned" && changed.reason, "mismatch");
  assert.ok(changed.status === "unsigned" && changed.error instanceof WalletChangedBytes);
});

test("a wallet refusal is told apart from a failure by its code or its words", () => {
  const named = (name: string, message: string) => Object.assign(new Error(message), { name });
  const cases: ReadonlyArray<readonly [string, unknown, boolean]> = [
    ["4001 with a neutral message", Object.assign(new Error("nope"), { code: 4001 }), true],
    ["4001 on a plain object", { code: 4001, message: "x" }, true],
    ["4001 on the cause", new Error("Signing failed", { cause: { code: 4001 } }), true],
    ["rejected", new Error("User rejected the request"), true],
    ["denied", new Error("Request denied"), true],
    ["declined", new Error("The user declined"), true],
    ["cancelled", new Error("Transaction was cancelled"), true],
    ["closed", new Error("Popup closed"), true],
    ["closed window, other order", new Error("User closed the wallet window"), true],
    ["closed connection is a failure", new Error("WebSocket connection closed before a response"), false],
    ["closed socket is a failure", new TypeError("socket closed"), false],
    ["closed by user", new Error("The request was closed by user"), true],
    ["camel-case closed popup", Object.assign(new Error("Wallet window"), { name: "PopupClosedError" }), true],
    ["snake-case closed popup", new Error("popup_closed"), true],
    ["a transport cancellation is a failure", new Error("Signing failed after transport cancellation"), false],
    ["a user cancellation", new Error("User cancellation"), true],
    ["a timeout that also closed the window is a failure", Object.assign(new Error("The signing window closed"), { code: "client_request_timeout" }), false],
    ["a timed-out request is a failure", new Error("User request timed out"), false],
    ["4001 wins over timeout words", Object.assign(new Error("timeout"), { code: 4001 }), true],
    ["a Privy timeout code beside a closed window is a failure", Object.assign(new Error("The signing window closed"), { privyErrorCode: "client_request_timeout" }), false],
    ["a timeout on the cause beside a closed window is a failure", new Error("The signing window closed", { cause: Object.assign(new Error("Request timed out"), { code: "ETIMEDOUT" }) }), false],
    ["a timeout code alone on the cause beside a closed window is a failure", new Error("The signing window closed", { cause: { code: "ETIMEDOUT" } }), false],
    ["a user cancel", new Error("User cancel"), true],
    ["a failure that only mentions a user is not a cancel", new Error("User request failed: rejecting duplicate nonce"), false],
    ["a refusal that mentions a timeout is still a refusal", new Error("User denied request signature. Request timeout is 60s"), true],
    ["a provider's own cancel name on a timeout is a failure", named("RequestCancelledError", "Request timed out"), false],
    ["a null-prototype error is a failure, not a throw", Object.create(null) as object, false],
    ["a throwing getter is a failure, not a throw", Object.defineProperty({}, "message", { get() { throw new Error("boom"); } }), false],
    ["a plain object with a refusal message", { message: "User rejected the request." }, true],
    ["dismissed", new Error("Dismissed by user"), true],
    ["camel-case name, neutral message", named("UserRejectedRequestError", "x"), true],
    ["network error", new Error("Network error"), false],
    ["other code", Object.assign(new Error("boom"), { code: 5000 }), false],
    ["non-Error string with a word", "cancelled", true],
    ["non-Error string without one", "nope", false],
    ["null", null, false],
  ];
  for (const [label, error, expected] of cases) assert.equal(isWalletRejection(error), expected, label);
});
