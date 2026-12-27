import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { messageWithIntent, parseSerializedSignature } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

import { createManualPrivy } from "./privy-manual.ts";

const user = "did:privy:test-user";
const key = Ed25519Keypair.generate();
const address = key.toSuiAddress();
const walletId = "test-wallet";
const wallet = { walletId, address };
const endpoint = "https://api.privy.io/v1/wallets/test-wallet";
const linked = {
  id: walletId, address, type: "wallet", chain_type: "sui", connector_type: "embedded",
  wallet_client_type: "privy", recovery_method: "privy-v2", imported: false, user_can_sign: true, delegated: false,
};
const grant = { signer_id: "signer", override_policy_ids: ["policy"] };
const details = {
  id: walletId, address, chain_type: "sui", owner_id: "owner-quorum", imported_at: null,
  public_key: Buffer.from(key.getPublicKey().toSuiBytes()).toString("hex"), additional_signers: [grant],
};
const auth = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const credentials = { PRIVY_APP_ID: "app", PRIVY_APP_SECRET: "synthetic" };
const config = {
  ...credentials, BLAST_TELEGRAM_SIGNER_ID: "signer", BLAST_TELEGRAM_POLICY_ID: "policy",
  BLAST_TELEGRAM_SIGNER_KEY: "wallet-auth:" + auth.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
};

async function transaction(sender = address) {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setGasPrice(1_000);
  tx.setGasBudget(50_000_000);
  tx.setGasPayment([{ objectId: "0x1", version: "1", digest: "11111111111111111111111111111111" }]);
  tx.setExpiration({ Epoch: "1" });
  tx.transferObjects([tx.splitCoins(tx.gas, [1])[0]], sender);
  return tx.build();
}

test("lists only this user's embedded Privy v2 Sui wallets and checks live signer state without a private key", async () => {
  assert.equal(createManualPrivy({}), null);
  assert.equal(createManualPrivy({ PRIVY_APP_ID: "app" }), null);
  const calls: string[] = [];
  const accounts = [linked, ...[
    { imported: true }, { user_can_sign: false }, { id: "../escape" }, { id: null },
    { recovery_method: "privy" }, { connector_type: "external" }, { wallet_client_type: "other" },
    { type: "smart_wallet" }, { chain_type: "solana" },
  ].map((patch) => ({ ...linked, ...patch }))];
  const api = createManualPrivy({ ...config, BLAST_TELEGRAM_SIGNER_KEY: undefined }, async (url, init) => {
    calls.push(String(url));
    return Response.json(init?.method === "GET" && String(url) === endpoint
      ? details : { id: user, linked_accounts: accounts });
  })!;
  assert.deepEqual(await api.wallets(user), [{ ...wallet, delegated: true, otherSigners: false }]);
  assert.deepEqual(calls, ["https://api.privy.io/v1/users/" + encodeURIComponent(user), endpoint]);
  await assert.rejects(api.signer(wallet));
  await assert.rejects(api.wallets("did:privy:../escape"));
  assert.equal(calls.length, 2);

  // An older entry without the ownership flags counts only as the registered wallet, and a flag that says no still does.
  accounts.splice(0, accounts.length, { ...linked, imported: undefined, user_can_sign: undefined } as unknown as typeof linked);
  assert.deepEqual(await api.wallets(user), []);
  assert.deepEqual(await api.wallets(user, key.toSuiAddress().replace(/.$/, (digit) => digit === "0" ? "1" : "0")), []);
  assert.deepEqual(await api.wallets(user, address), [{ ...wallet, delegated: true, otherSigners: false }]);
  accounts[0] = { ...linked, imported: true };
  assert.deepEqual(await api.wallets(user, address), []);
});

test("rejects extra signers, missing or different override policies, and incomplete configuration", async () => {
  for (const grants of [
    [], [grant, { ...grant, signer_id: "another" }], [{ signer_id: "another", override_policy_ids: ["policy"] }],
    [{ signer_id: "signer" }], ...[[], ["other"], ["policy", "other"]].map((override_policy_ids) => [{ ...grant, override_policy_ids }]),
  ]) {
    const api = createManualPrivy(config, async (url) => Response.json(String(url) === endpoint
      ? { ...details, additional_signers: grants } : { id: user, linked_accounts: [linked] }))!;
    assert.deepEqual(await api.wallets(user), [{ ...wallet, delegated: false, otherSigners: grants.length !== 0 }]);
    await assert.rejects(api.signer(wallet));
  }
  for (const patch of [
    { BLAST_TELEGRAM_SIGNER_ID: undefined }, { BLAST_TELEGRAM_POLICY_ID: undefined },
    { BLAST_TELEGRAM_SIGNER_KEY: "wallet-auth:bad" },
    { BLAST_TELEGRAM_SIGNER_KEY: "wallet-auth:" + generateKeyPairSync("ed25519").privateKey
      .export({ type: "pkcs8", format: "der" }).toString("base64") },
  ]) {
    await assert.rejects(createManualPrivy({ ...config, ...patch }, async () => Response.json(details))!.signer(wallet));
  }
});

test("checks identity, active status, owner, key and bounded provider responses", async () => {
  const mismatched = createManualPrivy(config, async () => Response.json({ id: "another", linked_accounts: [linked] }))!;
  await assert.rejects(mismatched.wallets(user));
  for (const patch of [
    { id: "another" }, { address: "0x1" }, { chain_type: "ethereum" }, { owner_id: null }, { owner_id: "signer" },
    { imported_at: 1 }, { archived_at: 123 }, { additional_signers: undefined },
    { public_key: Ed25519Keypair.generate().getPublicKey().toBase64() },
    { public_key: key.getPublicKey().toBase64() + "!!" },
  ]) {
    await assert.rejects(createManualPrivy(config, async () => Response.json({ ...details, ...patch }))!.signer(wallet));
  }
  for (const response of [
    Response.redirect("https://example.invalid"), Response.json({ ...details, excess: "x".repeat(262144) }),
    new Response("synthetic private detail", { status: 500 }),
  ]) {
    await assert.rejects(createManualPrivy(config, async () => response)!.signer(wallet), /identity provider is unavailable/);
  }
});

test("only signs canonical transaction data for this sender and rechecks revocation before every POST", async () => {
  const requests: string[] = [];
  const api = createManualPrivy(config, async (_, init) => {
    requests.push(init!.method!);
    return Response.json(requests.length === 1 ? details : { ...details, additional_signers: [] });
  })!;
  await assert.rejects(api.signer({ ...wallet, walletId: "../other" }));
  const signer = await api.signer(wallet);
  const bytes = await transaction();
  await assert.rejects(signer.sign(new Uint8Array(32)));
  await assert.rejects(signer.signPersonalMessage(bytes));
  await assert.rejects(signer.signWithIntent(bytes, "TransactionData"));
  await assert.rejects(signer.signTransaction(new Uint8Array(32)));
  await assert.rejects(signer.signTransaction(await transaction("0x2")));
  await assert.rejects(signer.signTransaction(Buffer.concat([bytes, Buffer.of(0)])));
  assert.deepEqual(requests, ["GET"]);
  await assert.rejects(signer.signTransaction(bytes));
  assert.deepEqual(requests, ["GET", "GET"]);
});

test("P-256 authorization covers the endpoint, expiry and exact Sui intent bytes, then verifies Ed25519", async () => {
  const bytes = await transaction();
  const expected = await key.signTransaction(bytes);
  const parsed = parseSerializedSignature(expected.signature);
  assert.ok(parsed.signature);
  const signature = "0x" + Buffer.from(parsed.signature).toString("hex");
  const calls: { url: string; init: RequestInit }[] = [];
  const api = createManualPrivy(config, async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return Response.json(init?.method === "POST" ? { method: "raw_sign", data: { signature, encoding: "hex" } }
      : { ...details, public_key: key.getPublicKey().toBase64() });
  })!;
  const signer = await api.signer(wallet);
  assert.equal(signer.toSuiAddress(), address);
  const start = Date.now();
  const input = bytes.slice();
  const result = signer.signTransaction(input);
  input.fill(0);
  assert.deepEqual(await result, expected);
  assert.deepEqual(calls.map(({ url }) => url), [endpoint, endpoint, endpoint + "/raw_sign"]);
  for (const { init } of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal);
    assert.equal(new Headers(init.headers).get("authorization"), "Basic " + Buffer.from("app:synthetic").toString("base64"));
  }
  const { url, init } = calls[2];
  const headers = new Headers(init.headers);
  const expiry = headers.get("privy-request-expiry");
  assert.ok(Number(expiry) > start && Number(expiry) <= Date.now() + 5_000);
  const body = { params: {
    bytes: Buffer.from(messageWithIntent("TransactionData", bytes)).toString("hex"),
    encoding: "hex", hash_function: "blake2b256",
  } };
  assert.deepEqual(JSON.parse(String(init.body)), body);
  const payload = { body, headers: { "privy-app-id": "app", "privy-request-expiry": expiry }, method: "POST", url, version: 1 };
  assert.ok(verify("sha256", Buffer.from(JSON.stringify(payload)), auth.publicKey,
    Buffer.from(headers.get("privy-authorization-signature")!, "base64")));
});

test("a well-formed signature over different bytes cannot leave the adapter", async () => {
  const wrong = await key.signTransaction(await transaction("0x2"));
  const parsed = parseSerializedSignature(wrong.signature);
  assert.ok(parsed.signature);
  const signature = "0x" + Buffer.from(parsed.signature).toString("hex");
  const api = createManualPrivy(config, async (_, init) => Response.json(init?.method === "POST"
    ? { method: "raw_sign", data: { signature, encoding: "hex" } } : details))!;
  await assert.rejects((await api.signer(wallet)).signTransaction(await transaction()), /invalid response/);
});

test("the separate AI wallet is excluded from manual selection even with a matching delegation", async () => {
  const api = createManualPrivy(config, async (url, init) => {
    assert.equal(init?.method, "GET");
    return Response.json(String(url) === endpoint
      ? { ...details, external_id: "blast_ai_owner" }
      : { id: user, linked_accounts: [linked] });
  });
  assert.ok(api);
  assert.deepEqual(await api.wallets(user), []);
  await assert.rejects(api.signer(wallet));
});
