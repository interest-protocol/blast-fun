import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import test from "node:test";
import { messageWithIntent, parseSerializedSignature } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { bcs } from "@mysten/sui/bcs";
import { endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { requestGateIssuedAt, rotatingGateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";

import { SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { APP_DID as DID, APP_ORIGIN as ORIGIN, appKit, appRequest as request } from "../../../../test/fixtures/modules/social/app-kit.ts";
import { SigningRequestError } from "@blast/server/modules/social/telegram/privy-sui.ts";
import { createManualPrivy } from "../telegram/privy-manual.ts";
import { createSocialAppRoutes } from "./route.ts";

const NOW = 1_790_000_000_000;
const key = Ed25519Keypair.generate();
const address = key.toSuiAddress();
const FRIEND = `0x${"c4".repeat(32)}`;
/** What `transaction` sends, as its withdrawal is recorded. */
const RECORDED = { recipient: FRIEND, coin_type: SUI_COIN_TYPE, amount: "1" };
const API = "https://api.privy.io/v1";
const linked = {
  id: "wallet-1", address, type: "wallet", chain_type: "sui", connector_type: "embedded",
  wallet_client_type: "privy", recovery_method: "privy-v2", imported: false, user_can_sign: true,
};
const record = {
  id: "wallet-1", address, chain_type: "sui", owner_id: "owner", imported_at: null,
  public_key: Buffer.from(key.getPublicKey().toSuiBytes()).toString("hex"), additional_signers: [] as unknown[],
};
const person = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

/** Privy as its documentation describes it: it checks the person's proof, then signs what the proof covers. */
function fakePrivy(patch: Partial<typeof record> = {}) {
  const posts: RequestInit[] = [];
  const api = createManualPrivy({ PRIVY_APP_ID: "app", PRIVY_APP_SECRET: "synthetic" }, async (input, init) => {
    const url = String(input);
    if (init?.method !== "POST")
      return Response.json(url.startsWith(API + "/users/") ? { id: DID, linked_accounts: [linked] } : { ...record, ...patch });
    posts.push(init);
    const headers = new Headers(init.headers);
    const payload = JSON.stringify({
      body: JSON.parse(String(init.body)),
      headers: { "privy-app-id": "app", "privy-request-expiry": headers.get("privy-request-expiry") },
      method: "POST", url, version: 1,
    });
    if (!verify("sha256", Buffer.from(payload), person.publicKey, Buffer.from(headers.get("privy-authorization-signature")!, "base64")))
      return Response.json({ error: "No valid authorization signatures were provided. private detail" }, { status: 401 });
    const intent = Buffer.from(JSON.parse(String(init.body)).params.bytes, "hex");
    const raw = parseSerializedSignature((await key.signTransaction(intent.subarray(3))).signature).signature!;
    return Response.json({ method: "raw_sign", data: { encoding: "hex", signature: "0x" + Buffer.from(raw).toString("hex") } });
  })!;
  return { api, posts };
}

function harness(options: { account?: boolean; wallet?: string | null; patch?: Partial<typeof record>; appears?: boolean; recorded?: typeof RECORDED | null; createFails?: boolean; epoch?: bigint | null } = {}) {
  const privy = fakePrivy(options.patch);
  const created: string[] = [];
  let wallet = options.wallet === undefined ? address : options.wallet;
  const kit = appKit({ account: options.account, walletAddress: address });
  const keys = rotatingGateKeys("app-route-secret-of-at-least-32-characters", null);
  const routes = createSocialAppRoutes({
    kit, gateKeys: () => keys, findWallet: async () => wallet, privy: () => privy.api, now: () => NOW,
    currentEpoch: async () => { if (options.epoch === null) throw new Error("private detail"); return options.epoch ?? 7n; },
    recordedTransfer: async () => (options.recorded === undefined ? RECORDED : options.recorded),
    createWallet: async ({ externalId }) => {
      created.push(externalId!);
      if (options.appears !== false) wallet = address;
      if (options.createFails) throw new PrivyAdapterError("PROVIDER_UNAVAILABLE");
    },
  });
  return { routes, keys, created, posts: privy.posts };
}

async function code(response: Response) {
  return [response.status, (await response.json()).error.code];
}

const window = (minEpoch: string | null, maxEpoch: string | null) => ({ ValidDuring: { minEpoch, maxEpoch, minTimestamp: null, maxTimestamp: null, chain: SUI_MAINNET_CHAIN_IDENTIFIER, nonce: 1 } });

async function transaction(sender = address, expiration: Parameters<Transaction["setExpiration"]>[0] = window("7", "8"), endMs: number | null = NOW + 150_000, to = FRIEND) {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setGasPrice(1_000);
  tx.setGasBudget(50_000_000);
  tx.setGasPayment([{ objectId: "0x1", version: "1", digest: "11111111111111111111111111111111" }]);
  tx.setExpiration(expiration);
  const [coin] = tx.splitCoins(tx.gas, [1]);
  tx.moveCall({ target: "0x2::coin::value", typeArguments: [SUI_COIN_TYPE], arguments: [coin!] });
  tx.transferObjects([coin!], to);
  const bytes = await tx.build();
  if (endMs === null) return bytes;
  const data = bcs.TransactionData.parse(bytes).V1!;
  const kind = endingAt(bcs.TransactionKind.serialize(data.kind).toBytes(), endMs);
  return bcs.TransactionData.serialize({ V1: { ...data, kind: bcs.TransactionKind.parse(kind) } }).toBytes();
}

/** What the phone does: build the payload from the bytes it checked, and sign that. */
function approve(bytes: Uint8Array, expiresAtMs = NOW + 60_000, walletId = "wallet-1") {
  const payload = JSON.stringify({
    body: { params: { bytes: Buffer.from(messageWithIntent("TransactionData", bytes)).toString("hex"), encoding: "hex", hash_function: "blake2b256" } },
    headers: { "privy-app-id": "app", "privy-request-expiry": String(expiresAtMs) },
    method: "POST", url: `${API}/wallets/${walletId}/raw_sign`, version: 1,
  });
  return {
    wallet_id: walletId, transaction_bytes: Buffer.from(bytes).toString("base64"), expires_at_ms: expiresAtMs,
    authorization_signature: sign("sha256", Buffer.from(payload), person.privateKey).toString("base64"),
  };
}

test("a verified Privy token gets the gate cookie; a bad token or a website wallet session gets none", async () => {
  const { routes, keys } = harness({ account: false });
  const answer = await routes.session(request("POST", "app-session"), testClient());
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), { expires_in_seconds: 7200 });
  const cookie = answer.headers.get("set-cookie")!.split(";", 1)[0];
  assert.equal(requestGateIssuedAt(new Request(ORIGIN + "/api/social/feed", { headers: { cookie } }), keys, NOW), NOW / 1000);

  for (const headers of [{ authorization: "Bearer bad" }, {}, { cookie: "__Host-blast_wallet=" + "a".repeat(43), origin: ORIGIN }]) {
    const refused = await routes.session(request("POST", "app-session", undefined, headers as Record<string, string>), testClient());
    assert.equal(refused.status, 401);
    assert.doesNotMatch(refused.headers.get("set-cookie") ?? "", /blast_gate/);
  }
});

test("reading never makes a wallet, and only a person with an account can make one", async () => {
  const empty = harness({ wallet: null });
  assert.deepEqual(await (await empty.routes.wallet(request("GET", "app-wallet"), testClient())).json(), { wallet: null });
  assert.deepEqual(empty.created, []);

  const stranger = harness({ wallet: null, account: false });
  assert.deepEqual(await code(await stranger.routes.createWallet(request("POST", "app-wallet"), testClient())), [409, "account_required"]);
  assert.deepEqual(stranger.created, []);

  const mine = { wallet: { id: "wallet-1", address, other_signers: false } };
  for (let tap = 0; tap < 2; tap++)
    assert.deepEqual(await (await empty.routes.createWallet(request("POST", "app-wallet"), testClient())).json(), mine);
  assert.equal(empty.created.length, 1, "a second tap finds the first wallet");

  const slow = harness({ wallet: null, appears: false });
  for (let tap = 0; tap < 2; tap++)
    assert.deepEqual(await code(await slow.routes.createWallet(request("POST", "app-wallet"), testClient())), [503, "service_unavailable"]);
  assert.match(slow.created[0], /^blast_main_[A-Za-z0-9_-]{43}$/);
  assert.equal(slow.created[1], slow.created[0], "Privy refuses a second wallet with this id");

  // Privy refused the create because the first one worked after all.
  const refused = harness({ wallet: null, createFails: true });
  assert.deepEqual(await (await refused.routes.createWallet(request("POST", "app-wallet"), testClient())).json(), mine);
});

test("the wallet says when another key may sign for it, and never answers with a different address", async () => {
  const shared = harness({ patch: { additional_signers: [{ signer_id: "bot" }] } });
  assert.equal((await (await shared.routes.wallet(request("GET", "app-wallet"), testClient())).json()).wallet.other_signers, true);
  const other = harness({ wallet: Ed25519Keypair.generate().toSuiAddress() });
  assert.deepEqual(await code(await other.routes.wallet(request("GET", "app-wallet"), testClient())), [503, "service_unavailable"]);
});

test("the person's proof for exactly these bytes gives a valid Sui signature", async () => {
  const { routes, posts } = harness();
  const bytes = await transaction();
  const answer = await routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient());
  assert.equal(answer.status, 200);
  const { signature } = await answer.json();
  assert.equal(signature, (await key.signTransaction(bytes)).signature);
  assert.equal(posts.length, 1);
});

test("a proof for other bytes, another time or another wallet is refused", async () => {
  const { routes } = harness();
  const good = approve(await transaction());
  const changed = await transaction(address, window("7", "7"));
  for (const patch of [
    { transaction_bytes: Buffer.from(changed).toString("base64") },
    { expires_at_ms: good.expires_at_ms + 1 },
    { authorization_signature: approve(await transaction(), NOW + 60_000, "wallet-2").authorization_signature },
  ]) {
    const answer = await routes.sign(request("POST", "app-wallet/sign", { ...good, ...patch }), testClient());
    assert.deepEqual(await code(answer), [400, "approval_refused"]);
  }
});

test("a withdrawal is signed only once its digest is on record; a trade needs no such record", async () => {
  const withdrawal = harness({ recorded: null });
  assert.deepEqual(await code(await withdrawal.routes.sign(request("POST", "app-wallet/sign", approve(await transaction())), testClient())), [409, "transfer_unrecorded"]);
  const padded = Transaction.from(await transaction());
  padded.moveCall({ target: "0x1::string::utf8", arguments: [padded.pure.vector("u8", [])] });
  assert.deepEqual(await code(await withdrawal.routes.sign(request("POST", "app-wallet/sign", approve(await padded.build())), testClient())), [409, "transfer_unrecorded"]);
  assert.equal(withdrawal.posts.length, 0);
  for (const other of [{ recipient: address }, { coin_type: USDC_COIN_TYPE }, { amount: "2" }]) {
    const { routes, posts } = harness({ recorded: { ...RECORDED, ...other } });
    assert.deepEqual(await code(await routes.sign(request("POST", "app-wallet/sign", approve(await transaction())), testClient())), [409, "transfer_unrecorded"], "the record names another withdrawal");
    assert.equal(posts.length, 0);
  }

  const trade = new Transaction();
  trade.setSender(address);
  trade.setGasPrice(1_000);
  trade.setGasBudget(50_000_000);
  trade.setGasPayment([{ objectId: "0x1", version: "1", digest: "11111111111111111111111111111111" }]);
  trade.setExpiration(window("7", "7"));
  trade.moveCall({ target: "0xabc::router::swap" });
  assert.equal((await withdrawal.routes.sign(request("POST", "app-wallet/sign", approve(await trade.build())), testClient())).status, 200);
});

test("a withdrawal of another coin than USDC is signed only while its own end is near and ahead", async () => {
  for (const [endMs, expected] of [
    [null, [400, "invalid_request"]], [NOW + 180_001, [400, "invalid_request"]], [NOW, [400, "approval_refused"]],
  ] as const) {
    const { routes, posts } = harness();
    const bytes = await transaction(address, undefined, endMs);
    assert.deepEqual(await code(await routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient())), expected);
    assert.equal(posts.length, 0);
  }
});

test("only Privy's own words about the proof count as a refused proof", () => {
  for (const [status, error, refused] of [
    [401, "The request has expired. private detail", true],
    [401, "Missing `privy-authorization-signature` header or no signatures provided.", true],
    [401, "Invalid app ID or app secret.", false],
    [500, "The request has expired.", false],
  ] as const) {
    const failure = new SigningRequestError(status, { error });
    assert.equal(failure.proofRefused, refused, error);
    assert.doesNotMatch(failure.reason, /private/);
  }
});

test("a bad request never reaches Privy's signer", async () => {
  const bytes = await transaction();
  const { routes, posts } = harness();
  for (const [body, expected] of [
    [approve(bytes, NOW), "approval_refused"],
    [approve(bytes, NOW + 5 * 60_000 + 1), "approval_refused"],
    [approve(await transaction("0x2")), "invalid_request"],
    [approve(await transaction(address, { None: true })), "invalid_request"],
    [approve(await transaction(address, { Epoch: "8" })), "invalid_request"],
    [approve(await transaction(address, window("7", "9"))), "invalid_request"],
    [approve(await transaction(address, window("8", "7"))), "invalid_request"],
    [approve(await transaction(address, window(null, "8"))), "invalid_request"],
    [approve(Buffer.concat([bytes, Buffer.of(0)])), "invalid_request"],
    [approve(new Uint8Array(32)), "invalid_request"],
    [{ ...approve(bytes), extra: true }, "invalid_request"],
  ] as const) {
    assert.deepEqual(await code(await routes.sign(request("POST", "app-wallet/sign", body), testClient())), [400, expected]);
  }
  for (const [options, expected] of [[{ account: false }, "account_required"], [{ wallet: null }, "blast_wallet_missing"]] as const) {
    const none = harness(options);
    assert.deepEqual(await code(await none.routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient())), [409, expected]);
    assert.equal(none.posts.length, 0);
  }
  assert.equal(posts.length, 0);
});

test("a transaction is signed only in the epochs it names, and never while Sui's epoch is unknown", async () => {
  const bytes = await transaction();
  for (const [epoch, expected] of [[6n, [400, "invalid_request"]], [9n, [400, "invalid_request"]], [null, [503, "service_unavailable"]]] as const) {
    const { routes, posts } = harness({ epoch });
    assert.deepEqual(await code(await routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient())), expected, String(epoch));
    assert.equal(posts.length, 0);
  }
  for (const epoch of [7n, 8n]) assert.equal((await harness({ epoch }).routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient())).status, 200);
});

test("a recorded withdrawal to one of Sui's own addresses is not signed", async () => {
  const system = `0x${"2".padStart(64, "0")}`;
  const { routes, posts } = harness({ recorded: { ...RECORDED, recipient: system } });
  const bytes = await transaction(address, undefined, undefined, system);
  assert.deepEqual(await code(await routes.sign(request("POST", "app-wallet/sign", approve(bytes)), testClient())), [422, "invalid_recipient"]);
  assert.equal(posts.length, 0);
});
