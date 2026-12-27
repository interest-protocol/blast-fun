import assert from "node:assert/strict";
import { generateKeyPairSync, sign as prove, verify } from "node:crypto";
import test from "node:test";
import { Wallet, zeroPadValue } from "ethers";

import type { AppApproval } from "@blast/core/modules/social/contracts/app-orders.ts";
import { createPrivyTransport } from "../../telegram/privy-sui.ts";
import type { BuiltTransaction } from "../chains.ts";
import { ACCOUNT_CONTRACT, delegationCode } from "./batch.ts";
import { approveCall, createRobinhoodChain, transferCall, USDG } from "./chain.ts";
import { createRobinhoodNode } from "./node.ts";

// The account contract itself is Uniswap's and is not run here. These tests hold our side: what we let the person sign,
// what we pass on, and what we conclude from the chain.
const COIN = `0x${"c0".repeat(20)}`;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
  : JSON.stringify(value);

function setUp({ delegated = false } = {}) {
  const person = Wallet.createRandom(), signer = { by: person }, payer = new Wallet(Wallet.createRandom().privateKey);
  const owner = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const me = person.address.toLowerCase();
  const covered = (body: unknown, expiry: string) => Buffer.from(canonical({
    version: 1, method: "POST", url: "https://api.privy.io/v1/wallets/w1/rpc", body, headers: { "privy-app-id": "app", "privy-request-expiry": expiry },
  }));
  // Privy as its documentation describes it: it checks the owner's proof, then signs what the proof covers.
  const privy = createPrivyTransport({ PRIVY_APP_ID: "app", PRIVY_APP_SECRET: "secret" }, async (_url, init) => {
    const headers = new Headers(init?.headers), body = JSON.parse(String(init?.body));
    if (!verify("sha256", covered(body, headers.get("privy-request-expiry")!), owner.publicKey, Buffer.from(headers.get("privy-authorization-signature")!, "base64"))) {
      return Response.json({ error: "No valid authorization signatures were provided" }, { status: 401 });
    }
    if (body.method === "eth_signTypedData_v4") {
      const { domain, types, message } = body.params.typed_data;
      delete types.EIP712Domain;
      return Response.json({ data: { signature: await signer.by.signTypedData(domain, types, message) } });
    }
    const { contract, chain_id, nonce } = body.params;
    const { r, s, yParity } = signer.by.authorizeSync({ address: contract, chainId: chain_id, nonce }).signature;
    return Response.json({ data: { authorization: { contract, chain_id, nonce, r, s, y_parity: yParity } } });
  })!;
  const chain = { time: 1_000_000, ran: false, balance: 10n ** 18n, sent: [] as string[], refuse: 0, answers: {} as Record<string, unknown> };
  const node = createRobinhoodNode("https://node.test", {}, async (_url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    if (method === "eth_sendRawTransaction") {
      if (chain.refuse > 0) { chain.refuse -= 1; return Response.json({ error: { code: -32000 } }); }
      chain.sent.push(params[0]);
    }
    const answers: Record<string, unknown> = {
      eth_getBlockByNumber: { number: "0x64", timestamp: `0x${chain.time.toString(16)}`, baseFeePerGas: "0x1312d00" },
      eth_getCode: delegated ? delegationCode : "0x", eth_getBalance: `0x${chain.balance.toString(16)}`, eth_getTransactionCount: "0x7",
      eth_getStorageAt: chain.ran ? "0x1" : "0x0", eth_estimateGas: "0x30d40", eth_sendRawTransaction: `0x${"ab".repeat(32)}`, ...chain.answers,
    };
    return Response.json({ result: answers[method] });
  });
  const port = createRobinhoodChain({ node, privy, feePayer: payer, maxFeeWei: 10n ** 15n });
  const build = async () => {
    const built = await port.buildBatch({
      sender: me, calls: [transferCall(USDG, `0x${"fe".repeat(20)}`, 60_000n), approveCall(USDG, COIN, 19_940_000n)],
      pay: { assetId: `robinhood:${USDG}`, atoms: 20_000_000n }, receive: { assetId: `robinhood:${COIN}`, minAtoms: 5n, to: me, promised: true },
    }, AbortSignal.timeout(5_000));
    assert.ok(!("refused" in built));
    return built;
  };
  const approve = ({ payload }: BuiltTransaction, over: { request?: unknown; expires?: number; setup?: boolean } = {}): AppApproval => {
    const expires = over.expires ?? Date.now() + 60_000;
    const proof = (body: unknown) => prove("sha256", covered(body, String(expires)), owner.privateKey).toString("base64");
    return {
      type: "evm_batch", authorization_signature: proof(over.request ?? payload.request), expires_at_ms: expires,
      ...(payload.setup && over.setup !== false ? { setup_authorization_signature: proof(payload.setup) } : {}),
    };
  };
  const sign = (built: BuiltTransaction, approval: AppApproval, address = me) =>
    port.sign({ built, approval, wallet: { walletId: "w1", address }, key: "attempt" });
  return { port, chain, build, approve, sign, me, signer, payer };
}
const signal = () => AbortSignal.timeout(5_000);

test("a wallet's first batch also asks for the account contract, on this chain and at its exact address", async () => {
  const { payload } = await setUp().build();
  assert.deepEqual(payload.setup, { method: "eth_sign7702Authorization", params: { chain_id: 4663, contract: ACCOUNT_CONTRACT, nonce: 7 } });
  assert.equal((await setUp({ delegated: true }).build()).payload.setup, null);
});

test("only the owner's proof for exactly the built batch is taken", async () => {
  const { build, approve, sign } = setUp();
  const built = await build(), other = await build();
  assert.ok(await sign(built, approve(built)));
  assert.equal(await sign(built, approve(built, { request: other.payload.request })), null, "a proof for another batch");
  assert.equal(await sign(built, approve(built, { expires: Date.now() - 1 })), null, "an old proof");
  assert.equal(await sign(built, approve(built, { setup: false })), null, "the setup without its proof");
  assert.equal(await sign(built, approve(built), `0x${"11".repeat(20)}`), null, "another wallet");
});

test("a signature by another key is never passed on", async () => {
  const { build, approve, sign, signer } = setUp({ delegated: true });
  const built = await build();
  signer.by = Wallet.createRandom();
  await assert.rejects(sign(built, approve(built)), { code: "PROVIDER_RESPONSE_INVALID" });
});

test("a refused number is tried again, a lost answer is not", async () => {
  const { port, chain, build, approve, sign } = setUp();
  const built = await build(), signed = (await sign(built, approve(built)))!;
  chain.refuse = 2;
  await port.send(signed);
  assert.equal(chain.sent.length, 1);
  chain.answers = { eth_sendRawTransaction: 1 };
  await assert.rejects(port.send(signed), { code: "ROBINHOOD_NODE_UNAVAILABLE" });
  assert.equal(chain.sent.length, 2);
});

test("a trade that costs Blast too much is not sent, and none is built without money for the fee", async () => {
  const { port, chain, build, approve, sign, me } = setUp();
  const built = await build(), signed = (await sign(built, approve(built)))!;
  chain.answers = { eth_estimateGas: "0x5f5e100" };
  await assert.rejects(port.send(signed), { code: "ROBINHOOD_FEE_LIMIT" });
  assert.equal(chain.sent.length, 0);
  chain.balance = 1n;
  assert.deepEqual(await port.buildBatch({ sender: me, calls: [transferCall(USDG, COIN, 1n)], pay: built.pay, receive: built.receive }, signal()), { refused: "network_fee_unavailable" });
});

test("never is said only by a block after the deadline that hasn't run it", async () => {
  const { port, chain, build, approve, sign } = setUp();
  const built = await build(), signed = (await sign(built, approve(built)))!;
  assert.ok(built.approveByMs / 1_000 <= chain.time + 120);
  chain.time += 180;
  assert.deepEqual(await port.outcome(signed, built, signal()), { status: "unknown" });
  chain.time += 1;
  assert.deepEqual(await port.outcome(signed, built, signal()), { status: "never" });
  chain.ran = true;
  chain.answers = { eth_getLogs: [] };
  assert.deepEqual(await port.outcome(signed, built, signal()), { status: "unknown" }, "it ran, and its transaction isn't found yet");
});

test("what arrived is counted from the transaction that ran this very batch", async () => {
  const { port, chain, build, approve, sign, me, payer } = setUp();
  const built = await build(), signed = (await sign(built, approve(built)))!;
  const { data } = JSON.parse(Buffer.from(signed.sendable).toString());
  const log = (address: string, from: string, to: string, atoms: number) => ({
    address, topics: [TRANSFER, zeroPadValue(from, 32), zeroPadValue(to, 32)], data: zeroPadValue(`0x${atoms.toString(16).padStart(4, "0")}`, 32), transactionHash: `0x${"ab".repeat(32)}`,
  });
  chain.ran = true;
  chain.answers = {
    eth_getLogs: [log(USDG, me, COIN, 1)],
    eth_getTransactionByHash: { from: payer.address, to: me, input: data },
    eth_getTransactionReceipt: { status: "0x1", logs: [log(COIN, USDG, me, 900), log(COIN, me, USDG, 100), log(USDG, COIN, me, 5)] },
  };
  assert.deepEqual(await port.outcome(signed, built, signal()), { status: "landed", transactionId: `0x${"ab".repeat(32)}`, receivedAtoms: 800n });
  chain.answers.eth_getTransactionByHash = { from: payer.address, to: me, input: JSON.parse(Buffer.from((await sign(await build(), approve(built)) ?? signed).sendable).toString()).data.replace(/.{8}$/, "") };
  assert.deepEqual(await port.outcome(signed, built, signal()), { status: "unknown" }, "another transaction of the same wallet");
});
