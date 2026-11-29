import assert from "node:assert/strict";
import test from "node:test";

import { Wallet } from "ethers";

import { mayanBridgeOutMessage, type MayanBridgeOutTerms } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { hasBridgeOutRecipientProof } from "./route.ts";

test("an Ethereum proof binds the recipient to this Sui wallet, amount, payout and refund until expiry", async () => {
  const wallet = new Wallet(`0x${"22".repeat(32)}`);
  const now = 1_795_918_000_000;
  const terms: MayanBridgeOutTerms = {
    ask: { from: "SUI", to: "ETH", amountIn64: "20000000000" },
    approval: { minimumOut: "10000000000000000", maximumRefundFeeUsdc: "1240000", minimumRefundUsdc: "5370000" },
    idempotencyKey: "bcbbfb2f-958c-46be-bbc4-a5351ac64c8e",
    sender: `0x${"11".repeat(32)}`,
    recipient: wallet.address.toLowerCase(),
    expiresAtMs: now + 60_000,
  };
  const proof = await wallet.signMessage(mayanBridgeOutMessage(terms));
  assert.equal(hasBridgeOutRecipientProof(terms, proof, now), true);
  assert.equal(hasBridgeOutRecipientProof(terms, proof, terms.expiresAtMs), false);
  for (const changed of [
    { ...terms, sender: `0x${"33".repeat(32)}` },
    { ...terms, recipient: `0x${"44".repeat(20)}` },
    { ...terms, ask: { ...terms.ask, amountIn64: "20000000001" } },
    { ...terms, approval: { ...terms.approval, minimumOut: "9000000000000000" } },
    { ...terms, approval: { ...terms.approval, minimumRefundUsdc: "5000000" } },
  ]) {
    assert.equal(hasBridgeOutRecipientProof(changed, proof, now), false);
  }
});
