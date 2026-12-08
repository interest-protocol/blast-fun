import assert from "node:assert/strict";
import test from "node:test";

import { outsideWalletRows } from "./account-wallets.ts";

const address = (tag: string) => `0x${tag.padStart(64, "0")}`;
const linked = (tag: string, kind: "embedded" | "slush" | "external") => ({ address: address(tag), kind, linked_at_ms: 1 });

test("the Wallets menu lists each signable linked wallet once, never the Privy or an embedded wallet, then the live session", () => {
  const wallets = [linked("a1", "embedded"), linked("b2", "slush"), linked("c3", "external"), linked("d4", "embedded"), linked("b2", "slush")];
  // The Privy wallet may arrive in a short spelling; it still matches its canonical row.
  assert.deepEqual(outsideWalletRows(wallets, "0xa1", null), [
    { address: address("b2"), kind: "slush" },
    { address: address("c3"), kind: "external" },
  ]);
  // A wallet-only session whose address the account does not list still gets its row, last.
  assert.deepEqual(outsideWalletRows(wallets, address("a1"), "0xe5").map((row) => row.address), [address("b2"), address("c3"), address("e5")]);
  // A live session for a listed wallet is that wallet's row, not a second one.
  assert.deepEqual(outsideWalletRows(wallets, null, "0xb2").map((row) => row.kind), ["slush", "external"]);
  assert.deepEqual(outsideWalletRows([], undefined, undefined), []);
});
