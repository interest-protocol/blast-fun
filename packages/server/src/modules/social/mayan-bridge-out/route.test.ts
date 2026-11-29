import assert from "node:assert/strict";
import test from "node:test";

import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { toBase58 } from "@mysten/sui/utils";
import { hexlify, Wallet } from "ethers";

import { mayanBridgeOutMessage, type MayanBridgeOutTerms } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { quoteMayanBridgeOut } from "./quote.ts";
import { hasBridgeOutRecipientProof } from "./route.ts";

test("an Ethereum proof binds the recipient to this Sui wallet, amount, payout and refund until expiry", async () => {
  const wallet = new Wallet(`0x${"22".repeat(32)}`);
  const now = 1_795_918_000_000;
  const terms: MayanBridgeOutTerms = {
    ask: { chain: "ethereum", from: "SUI", to: "native", amountIn64: "20000000000" },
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

test("a Solana signature proves the exact case-sensitive receiving address and route", async () => {
  const wallet = new Ed25519Keypair();
  const now = 1_795_918_000_000;
  const terms: MayanBridgeOutTerms = {
    ask: { chain: "solana", from: "USDC", to: "native", amountIn64: "20000000" },
    approval: { minimumOut: "270000000", maximumRefundFeeUsdc: "330000", minimumRefundUsdc: "19000000" },
    idempotencyKey: "bcbbfb2f-958c-46be-bbc4-a5351ac64c8e",
    sender: `0x${"11".repeat(32)}`,
    recipient: toBase58(wallet.getPublicKey().toRawBytes()),
    expiresAtMs: now + 60_000,
  };
  const proof = hexlify(await wallet.sign(new TextEncoder().encode(mayanBridgeOutMessage(terms))));
  assert.equal(hasBridgeOutRecipientProof(terms, proof, now), true);
  assert.equal(hasBridgeOutRecipientProof({ ...terms, recipient: terms.recipient.toLowerCase() }, proof, now), false);
  assert.equal(hasBridgeOutRecipientProof({ ...terms, ask: { ...terms.ask, chain: "base" } }, proof, now), false);
  const identity = Uint8Array.of(1, ...new Uint8Array(31));
  const invalid = { ...terms, recipient: toBase58(identity) };
  assert.equal(hasBridgeOutRecipientProof(invalid, hexlify(identity) + "00".repeat(32), now), false);
});

test("an unavailable Mayan quote is distinct from a successful response with no routes", async () => {
  const request = { from: "USDC", chain: "ethereum", to: "USDC", amountIn64: "20000000" } as const;
  const transfer = { sender: `0x${"11".repeat(32)}`, recipient: `0x${"22".repeat(20)}` };
  const ask = (response: Response) => quoteMayanBridgeOut(request, transfer, { fetch: async () => response });
  assert.deepEqual(await ask(new Response(null, { status: 503 })), { kind: "unavailable" });
  assert.deepEqual(await ask(Response.json({ minimumSdkVersion: [16, 1, 0], quotes: [] })), { kind: "no_route" });
  assert.deepEqual(await ask(Response.json({ minimumSdkVersion: [16, 1, 0], quotes: [{}] })), { kind: "unavailable" });
});
