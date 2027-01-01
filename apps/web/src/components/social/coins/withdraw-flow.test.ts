import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock, type TestContext } from "node:test";
import { fastTimeouts } from "../../../../test/fixtures/social/fast-timeouts.ts";
beforeEach(() => fastTimeouts());
afterEach(() => mock.restoreAll());

import { bcs } from "@mysten/sui/bcs";
import { RpcError, SuiGrpcClient } from "@mysten/sui/grpc";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder, Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SEND_SETTLES_WITHIN_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { selectedAccountSession, switchAccountSession } from "../account-selection.ts";
import type { TransactionSigner } from "#web/components/social/sponsored-transaction.ts";
import { readSponsoredBytes } from "#web/lib/sponsored-bytes.ts";
import { sponsoredWalletSigner } from "#web/lib/sui-signing.ts";
import { clearWithdrawReceipt, reloadAfterWithdrawal, rememberWithdrawDigest, saveWithdrawReceipt, withdrawAttempt } from "./withdraw-attempt.ts";
import { withdrawTransaction } from "@blast/core/lib/sui/withdraw-transaction.ts";
import { refusalMessage, runWithdraw, type WithdrawSigner } from "./withdraw-flow";

/**
 * Social UI-14: one withdrawal end to end against fakes: the social routes and
 * the presale sponsor answered from a script, the wallet's coins from an
 * in-memory client. Nothing reaches a chain.
 */

const SENDER = `0x${"1a".repeat(32)}`;
const RECIPIENT = `0x${"a3".repeat(32)}`;
const REQUEST = "0d2c4ab1-6c6f-4c1e-9d2a-7a1b2c3d4e5f";
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const OTHER_DIGEST = "11111111111111111111111111111111";
const RESERVATION = "6f1a5c2e-1111-4222-8333-944445555666";
const OBJECT_DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

/** The wallet's coins of any type: one object of 1,000 coins (6 decimals). */
const client = {
  core: {
    resolveTransactionPlugin: () => undefined,
    getBalance: async ({ coinType }: { coinType: string }) => ({ balance: { coinType, balance: "1000000000", coinBalance: "1000000000", addressBalance: "0" } }),
    listCoins: async ({ coinType }: { coinType: string }) => ({
      objects: [{ objectId: `0x${"d0".repeat(32)}`, version: "11", digest: OBJECT_DIGEST, balance: "1000000000", type: `0x2::coin::Coin<${coinType}>` }],
      hasNextPage: false,
      cursor: null,
    }),
  },
} as unknown as ClientWithCoreApi;

type Call = Readonly<{ method: string; path: string; body: Record<string, unknown> | null }>;

/** A scripted `fetch`: each route answers from `answers` in order; every call is recorded. */
function routes(answers: Record<string, ((body: Record<string, unknown>) => [number, unknown])[]>) {
  const calls: Call[] = [];
  const fetch = (async (path: string, init: RequestInit) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const key = `${init.method} ${path.replace(REQUEST, "{id}").replace(/sponsor\/[^/]+\/execute/, "sponsor/{r}/execute")}`;
    calls.push({ method: String(init.method), path, body });
    const next = answers[key]?.shift();
    if (!next) throw new Error(`no answer for ${key}`);
    const [status, answer] = next(body ?? {});
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

const transfer = (status: string, digest: string | null, failure: string | null = null) => (body: Record<string, unknown>): [number, unknown] => [
  status === "pending" ? 201 : status === "submitted" ? 202 : 200,
  { request_id: REQUEST, coin_type: body.coin_type, amount: body.amount, recipient: body.recipient, fee: "sponsored", status, digest, failure, created_at_ms: 1, settled_at_ms: null },
];

/** The end of the sponsor's reservation. */
const SEND_BY_MS = Date.parse("2026-12-24T10:00:00Z");

/** What the sponsor would answer: the caller's kind with gas data around it. */
const sponsor = (mutate?: (kind: Uint8Array) => Uint8Array) => (body: Record<string, unknown>): [number, unknown] => {
  const kind = fromBase64(String(body.transaction_kind_bytes));
  const bytes = bcs.TransactionData.serialize({
    V1: {
      kind: bcs.TransactionKind.parse(mutate ? mutate(kind) : kind),
      sender: String(body.sender),
      gasData: { payment: [], owner: `0x${"5b".repeat(32)}`, price: "1000", budget: "2000000" },
      expiration: { None: true },
    },
  }).toBytes();
  return [200, { reservation_id: RESERVATION, transaction_bytes: toBase64(bytes), sponsor_signature: "", expires_at_ms: SEND_BY_MS, gas_budget: "2000000" }];
};

function sponsoredSigner(signed: Uint8Array[]): WithdrawSigner {
  return { fee: "sponsored", address: SENDER, signTransaction: async (bytes) => (signed.push(bytes), "AAAA") };
}

const request = { requestId: REQUEST, coinType: SUI_COIN_TYPE, atoms: 100_000_000n, recipient: RECIPIENT };

/** Prepared wallet bytes, with gas chosen by the builder rather than the wallet. */
const buildWalletTransaction = async (transaction: Transaction): Promise<Uint8Array> => {
  const gas = transaction.getData().gasData;
  return bcs.TransactionData.serialize({ V1: {
    kind: { ProgrammableTransaction: { inputs: [], commands: [] } }, sender: SENDER,
    gasData: { payment: [], owner: SENDER, price: gas.price ?? "1000", budget: gas.budget ?? "2000000" },
    expiration: transaction.getData().expiration ?? { None: true },
  } }).toBytes();
};

const nativeBuild = Transaction.prototype.build;
beforeEach(() => mock.method(Transaction.prototype, "build", async function (this: Transaction, options: Parameters<Transaction["build"]>[0]) {
  return options?.onlyTransactionKind || options?.client instanceof SuiGrpcClient ? nativeBuild.call(this, options) : buildWalletTransaction(this);
}));

/** A wallet session's own signer, put on Blast's gas the way `blastWalletSigner` does. */
const walletSession = (signTransaction: Extract<TransactionSigner, { fee: "wallet" }>["signTransaction"]): WithdrawSigner =>
  sponsoredWalletSigner({ fee: "wallet", address: SENDER, signTransaction });

const walletClient = (executeTransaction: (input: Readonly<{ transaction: Uint8Array; signatures: readonly string[] }>) => Promise<unknown>) => ({
  core: {
    ...client.core,
    getCurrentSystemState: async () => ({ systemState: { epoch: "100" } }),
    getChainIdentifier: async () => ({ chainIdentifier: DIGEST }),
    executeTransaction,
  },
}) as unknown as ClientWithCoreApi;


test("native USDC withdrawal uses balance::send_funds with no gas payment", () => {
  const data = withdrawTransaction({ ...request, coinType: USDC_COIN_TYPE }, SENDER).getData();
  assert.equal(data.gasData.price, "0");
  assert.equal(data.gasData.budget, "0");
  assert.deepEqual(data.gasData.payment, []);
  assert.ok(data.commands.some((command) => command.MoveCall?.module === "balance" && command.MoveCall.function === "send_funds"));
  assert.equal(data.commands.some((command) => command.TransferObjects), false);
});

test("only a confirmed withdrawal balance shortage asks for a balance refresh", async (t) => {
  const shortage = `Insufficient balance of ${USDC_COIN_TYPE} for owner ${SENDER}. Required: 100000000, Available: 1`;
  let message = shortage;
  t.mock.method(Transaction.prototype, "build", async () => { throw new Error(message); });
  const { fetch, calls } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("pending", null)] });
  const signed: Uint8Array[] = [];
  const deps = { api: { getAccessToken: async () => null, fetch }, client: walletClient(async () => { throw new Error("withdrawal must stay unsigned"); }), signer: sponsoredSigner(signed) };
  const result = await runWithdraw(deps, { ...request, coinType: USDC_COIN_TYPE });
  assert.equal(result.status === "failed" && result.balanceChanged, true);
  message = "Connection lost";
  const unavailable = await runWithdraw(deps, request);
  assert.equal(unavailable.status === "failed" && unavailable.balanceChanged, undefined);
  assert.deepEqual(signed, []);
  assert.equal(calls.length, 2);
});

test("gasless USDC builds from coins or address balances, signs and executes directly, and retries only settle", async (t) => {
  for (const addressBalance of ["0", "1000000000"]) {
    const grpc = new SuiGrpcClient({ network: "mainnet", baseUrl: "https://fullnode.mainnet.sui.io:443" });
    t.mock.method(grpc.core, "getBalance", async ({ coinType }: { coinType: string }) => ({
      balance: { coinType, balance: "1000000000", coinBalance: addressBalance === "0" ? "1000000000" : "0", addressBalance },
    }));
    t.mock.method(grpc.core, "listCoins", async ({ coinType }: { coinType: string }) => addressBalance === "0"
      ? client.core.listCoins({ owner: SENDER, coinType })
      : { objects: [], hasNextPage: false, cursor: null });
    t.mock.method(grpc.core, "getCurrentSystemState", async () => ({ systemState: { epoch: "100", referenceGasPrice: "1000" } }));
    t.mock.method(grpc.core, "getChainIdentifier", async () => ({ chainIdentifier: DIGEST }));
    t.mock.method(grpc.transactionExecutionService, "simulateTransaction", async (input: Parameters<typeof grpc.transactionExecutionService.simulateTransaction>[0]) => {
      assert.equal(input.doGasSelection, false);
      if (addressBalance !== "0" && input.transaction?.expiration?.kind !== 3) {
        throw new Error("Invalid transaction expiration: expected ValidDuring");
      }
      return { response: { transaction: { transaction: input.transaction, effects: { status: { success: true }, epoch: 100n } } } };
    });
    const signed: Uint8Array[] = [];
    const submitted: Uint8Array[] = [];
    t.mock.method(grpc.core, "executeTransaction", async (input: { transaction: Uint8Array; signatures: string[] }) => {
      assert.deepEqual(input.signatures, ["AAAA"]);
      submitted.push(input.transaction);
      throw new Error("connection lost after submission");
    });
    const pending = (body: Record<string, unknown>) => transfer("submitted", String(body.digest))(body);
    const { fetch, calls } = routes({
      "PUT /api/social/me/transfers/{id}": [transfer("pending", null), ...Array.from({ length: 5 }, () => pending), pending, (body) => transfer("confirmed", String(body.digest))(body)],
    });
    let knownDigest: string | null = null;
    const deps = { api: { getAccessToken: async () => "t", fetch }, client: grpc, signer: sponsoredSigner(signed), onDigest: (digest: string | null) => { knownDigest = digest; } };
    const usdc = { ...request, coinType: USDC_COIN_TYPE, atoms: addressBalance === "0" ? request.atoms : 1_000_000_000n };
    const result = await runWithdraw(deps, usdc);
    assert.equal(result.status, "pending", result.status === "failed" ? result.message : undefined);
    assert.equal(signed.length, 1);
    assert.deepEqual(submitted, signed);
    assert.equal(calls[1]!.body!.transaction_bytes, toBase64(signed[0]!), "the first settlement brings the signed bytes");
    const data = bcs.TransactionData.parse(signed[0]!).V1!;
    assert.deepEqual(data.gasData, { payment: [], owner: SENDER, price: "0", budget: "0" });
    const expiry = data.expiration.ValidDuring;
    assert.ok(expiry, "gasless transfers retain replay protection");
    assert.deepEqual([expiry.minEpoch, expiry.maxEpoch, expiry.chain], ["100", "101", DIGEST]);
    const commands = data.kind.ProgrammableTransaction!.commands;
    assert.equal(commands.some((command) => command.TransferObjects), false);
    assert.ok(commands.some((command) => command.MoveCall?.module === "balance" && command.MoveCall.function === "send_funds"));
    if (addressBalance === "0") {
      assert.ok(commands.some((command) => command.MoveCall?.module === "coin" && command.MoveCall.function === "send_funds"), "the leftover coin is consumed into the sender's address balance");
    }
    assert.equal((await runWithdraw({ ...deps, knownDigest }, usdc)).status, "sent");
    assert.equal(submitted.length, 1);
    assert.equal(signed.length, 1);
    assert.ok(calls.every((call) => call.method === "PUT"), "no gas pool request");
  }
});

test("USDC that would leave less than a cent is refused before the wallet signs, with the amounts that work", async (t) => {
  t.mock.method(Transaction.prototype, "build", nativeBuild);
  const small = { core: {
    ...client.core,
    getCurrentSystemState: async () => ({ systemState: { epoch: "100" } }),
    getChainIdentifier: async () => ({ chainIdentifier: DIGEST }),
    getBalance: async ({ coinType }: { coinType: string }) => ({ balance: { coinType, balance: "1005000", coinBalance: "1005000", addressBalance: "0" } }),
    listCoins: async ({ coinType }: { coinType: string }) => ({ objects: [{ objectId: `0x${"d0".repeat(32)}`, version: "11", digest: OBJECT_DIGEST, balance: "1005000", type: `0x2::coin::Coin<${coinType}>` }], hasNextPage: false, cursor: null }),
  } } as unknown as ClientWithCoreApi;
  const sign = t.mock.fn<WithdrawSigner["signTransaction"]>(async () => { throw new Error("never asked"); });
  const { fetch } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)] });
  const result = await runWithdraw({ api: { getAccessToken: async () => null, fetch }, client: small, signer: { fee: "sponsored", address: SENDER, signTransaction: sign } }, { ...request, coinType: USDC_COIN_TYPE, atoms: 1_000_000n });
  assert.equal(result.status, "failed");
  assert.match(result.status === "failed" ? result.message : "", /Withdraw 1\.005 or 0\.995 USDC\. Nothing was sent\./);
  assert.equal(sign.mock.callCount(), 0);
});

test("switching during a gasless withdrawal preserves its digest so the original account can retry without sending twice", async (t) => {
  const key = "privy-withdrawal";
  const stored = new Map<string, string>();
  let storageReady = false;
  let reloads = 0;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const cookies = new Map([["blast_active_account", "privy"]]);
  const browser = {
    document: {
      get cookie() { return [...cookies].map(([name, value]) => `${name}=${value}`).join("; "); },
      set cookie(written: string) {
        const [name, value] = written.split(";", 1)[0]!.split("=");
        if (written.includes("Max-Age=0")) cookies.delete(name!);
        else cookies.set(name!, value!);
      },
    },
    location: { protocol: "https:", reload: () => { reloads += 1; } },
    sessionStorage: {
      getItem: (name: string) => stored.get(name) ?? null,
      setItem: (name: string, value: string) => {
        if (!storageReady) throw new Error("Storage unavailable");
        stored.set(name, value);
      },
      removeItem: (name: string) => { stored.delete(name); },
    },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => {
    clearWithdrawReceipt(key);
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: browser.document });
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  });

  const broadcasting = Promise.withResolvers<boolean>();
  const finishBroadcast = Promise.withResolvers<void>();
  const signed: Uint8Array[] = [];
  const mockNode = walletClient(async () => {
    broadcasting.resolve(switchAccountSession("wallet"));
    await finishBroadcast.promise;
    throw new Error("Connection lost after submission");
  });
  const confirmed = (body: Record<string, unknown>) => transfer("confirmed", String(body.digest))(body);
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), () => [503, {}], confirmed, confirmed],
  });
  const usdc = { ...request, coinType: USDC_COIN_TYPE };
  const deps = { api: { getAccessToken: async () => "t", fetch }, client: mockNode, signer: sponsoredSigner(signed) };
  const withdrawal = runWithdraw({
    ...deps, onDigest: (digest) => digest && saveWithdrawReceipt(key, { requestId: REQUEST, digest }),
  }, usdc);
  const switchedWhileBroadcasting = await broadcasting.promise;
  finishBroadcast.resolve();
  assert.equal(switchedWhileBroadcasting, false);
  assert.equal(selectedAccountSession(browser.document.cookie), "privy");
  const pending = await withdrawal;
  assert.equal(pending.status, "pending");
  assert.equal(switchAccountSession("wallet"), false, "an unsaved digest blocks the reload");
  storageReady = true;
  saveWithdrawReceipt(key, { requestId: REQUEST, digest: pending.digest });
  assert.equal(switchAccountSession("wallet"), true);
  assert.equal(reloads, 1);

  const reloaded: typeof import("./withdraw-attempt.ts") = await import(new URL("./withdraw-attempt.ts?reloaded", import.meta.url).href);
  const receipt = reloaded.readWithdrawReceipt(key);
  assert.ok(receipt);
  assert.deepEqual(receipt, { requestId: REQUEST, digest: pending.digest });
  const retried = await runWithdraw({ ...deps, knownDigest: receipt.digest }, { ...usdc, requestId: receipt.requestId });
  assert.equal(retried.status, "sent");
  assert.equal(signed.length, 1);
  assert.equal(calls.at(-1)?.body?.digest, pending.digest);
});

test("USDC wallet sessions receive a zero-gas transaction; sub-minimum requests never sign", async () => {
  const { fetch, calls } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("confirmed", DIGEST), transfer("pending", null), transfer("submitted", DIGEST), transfer("confirmed", DIGEST)] });
  let signed = 0;
  const signer = walletSession(async (bytes) => {
    signed += 1;
    const data = bcs.TransactionData.parse(bytes).V1!;
    assert.deepEqual(data.gasData.payment, []);
    assert.equal(data.gasData.price, "0");
    return { bytes: toBase64(bytes), signature: "AAAA" };
  });
  const deps = { api: { getAccessToken: async () => null, fetch }, client: walletClient(async () => ({ $kind: "Transaction" })), signer };
  assert.equal((await runWithdraw(deps, { ...request, coinType: USDC_COIN_TYPE, atoms: 10_000n })).status, "sent");
  assert.equal(calls.length, 2);
  assert.equal((await runWithdraw(deps, { ...request, coinType: USDC_COIN_TYPE, atoms: 9_999n })).status, "failed");
  assert.equal(signed, 1);
  assert.equal((await runWithdraw({ ...deps, knownDigest: DIGEST }, { ...request, coinType: USDC_COIN_TYPE, atoms: 9_999n })).status, "sent", "previously sent sub-minimum withdrawals still settle");
  assert.equal(signed, 1);
});

test("sponsored: record, sponsor the kind with intent withdraw, sign exactly the returned bytes, execute, settle", async () => {
  const signed: Uint8Array[] = [];
  const { calls, fetch } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("confirmed", DIGEST)],
    "POST /api/presale/sponsor": [sponsor()],
    // The execute route answers the digest of the bytes it sponsored, the ones signed here.
    "POST /api/presale/sponsor/{r}/execute": [() => [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "success", gas_used: "1" } }]],
  });
  const digests: (string | null)[] = [];
  const result = await runWithdraw(
    { api: { getAccessToken: async () => "privy-token", fetch }, client, signer: sponsoredSigner(signed), onDigest: (d) => digests.push(d) },
    request,
  );
  assert.equal(result.status, "sent");
  const digest = TransactionDataBuilder.getDigestFromBytes(signed[0]!);
  assert.deepEqual(digests, [digest]);
  assert.deepEqual(calls.map((call) => `${call.method} ${call.path}`), [
    `PUT /api/social/me/transfers/${REQUEST}`,
    "POST /api/presale/sponsor",
    "POST /api/presale/sponsor/6f1a5c2e-1111-4222-8333-944445555666/execute",
    `PUT /api/social/me/transfers/${REQUEST}`,
  ]);
  assert.deepEqual(calls[0]!.body, { coin_type: SUI_COIN_TYPE, amount: "100000000", recipient: RECIPIENT });
  assert.deepEqual(Object.keys(calls[1]!.body!).sort(), ["intent", "sender", "transaction_kind_bytes"]);
  assert.equal(calls[1]!.body!.intent, "withdraw");
  assert.deepEqual(calls[3]!.body, { coin_type: SUI_COIN_TYPE, amount: "100000000", recipient: RECIPIENT, digest, transaction_bytes: toBase64(signed[0]!) });
  assert.equal(signed.length, 1);
  // The kind sent is a transfer of a split of the sender's coin to the recipient, never the gas coin.
  const kind = bcs.TransactionKind.parse(fromBase64(String(calls[1]!.body!.transaction_kind_bytes)));
  const commands = kind.ProgrammableTransaction!.commands.map((command) => command.$kind);
  assert.ok(commands.includes("SplitCoins") && commands.at(-1) === "TransferObjects", String(commands));
});

test("sponsored: bytes that are not the sent kind are never signed", async () => {
  const signed: Uint8Array[] = [];
  const { fetch } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null)],
    "POST /api/presale/sponsor": [sponsor(() => bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [] } }).toBytes())],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.deepEqual(result, { status: "failed", message: "Blast returned a different transaction. Nothing was signed. Code: invalid_response.", digest: null });
  assert.equal(signed.length, 0);
});

test("a recorded digest is settled, never sent again; a refused record or sponsor stops before signing", async () => {
  const signed: Uint8Array[] = [];
  const again = routes({ "PUT /api/social/me/transfers/{id}": [transfer("submitted", DIGEST), transfer("confirmed", DIGEST)] });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch: again.fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.equal(result.status, "sent");
  assert.equal(again.calls.length, 2, "no sponsor call");

  const busy = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null)],
    "POST /api/presale/sponsor": [() => [503, { error: { code: "pool_unavailable", message: "x" } }]],
  });
  const refused = await runWithdraw({ api: { getAccessToken: async () => "t", fetch: busy.fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.deepEqual(refused, { status: "failed", message: "Withdrawals are paused for a moment. Nothing was sent. Try again soon. Code: pool_unavailable.", digest: null });
  const conflict = routes({ "PUT /api/social/me/transfers/{id}": [() => [409, { error: { code: "transfer_conflict", message: "x" } }]] });
  const stopped = await runWithdraw({ api: { getAccessToken: async () => "t", fetch: conflict.fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.equal(stopped.status, "failed");
  assert.equal(signed.length, 0);
});

test("a cancelled signature sends nothing; an aborted execution is reported as failed with its digest", async () => {
  const cancel = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)], "POST /api/presale/sponsor": [sponsor()] });
  const signer: WithdrawSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => Promise.reject(new Error("User rejected")) };
  assert.deepEqual(
    await runWithdraw({ api: { getAccessToken: async () => "t", fetch: cancel.fetch }, client, signer }, request),
    { status: "failed", message: "Withdrawal cancelled. Nothing was sent.", digest: null, cancelled: true },
  );
  // A wallet that fails to sign is a failure in its own words, never dressed as a cancel.
  const broken = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)], "POST /api/presale/sponsor": [sponsor()] });
  const failing: WithdrawSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => Promise.reject(new Error("Internal wallet error")) };
  assert.deepEqual(
    await runWithdraw({ api: { getAccessToken: async () => "t", fetch: broken.fetch }, client, signer: failing }, request),
    { status: "failed", message: "Your wallet could not sign. Reconnect it and try again. Nothing was sent. Code: sign_failed.", digest: null },
  );
  const signed: Uint8Array[] = [];
  const aborted = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("failed", DIGEST, "execution_failed")],
    "POST /api/presale/sponsor": [sponsor()],
    // The execute route answers the digest of the bytes it sponsored, the ones signed here.
    "POST /api/presale/sponsor/{r}/execute": [() => [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "failure", gas_used: "1" } }]],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch: aborted.fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.deepEqual(result, { status: "failed", message: "The withdrawal failed on Sui. Your coins did not move. Code: execution_failed.", digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!) });
});

// Astra, 2026-12-31: a signature that came after the sheet was closed still went out.
for (const coinType of [SUI_COIN_TYPE, USDC_COIN_TYPE]) {
  test(`a wallet that has not answered when the form is left sends nothing of ${coinType}, also when it signs after all`, async () => {
    const form = new AbortController();
    const { fetch, calls } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)], "POST /api/presale/sponsor": [sponsor()] });
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<string>();
    const executed: unknown[] = [];
    const digests: unknown[] = [];
    const run = runWithdraw({
      api: { getAccessToken: async () => "t", fetch }, press: form.signal, onDigest: (digest) => digests.push(digest),
      client: coinType === SUI_COIN_TYPE ? client : walletClient(async (input) => { executed.push(input); }),
      signer: { fee: "sponsored", address: SENDER, signTransaction: () => { asked.resolve(); return answer.promise; } },
    }, { ...request, coinType });
    await asked.promise;
    form.abort();
    assert.deepEqual(await run, { status: "failed", message: "Withdrawal cancelled. Nothing was sent.", digest: null, cancelled: true });
    answer.resolve("AAAA");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([executed, digests, calls.filter(({ path }) => path.includes("/execute"))], [[], [], []]);
  });
}

// Astra, 2026-12-31: Safari 16.4 to 17.3 has no `AbortSignal.any`, and there every withdrawal broke off.
test("a withdrawal is sent, and stopped, in a browser without AbortSignal.any", async (t) => {
  t.mock.method(AbortSignal, "any", () => assert.fail("a withdrawal must work without AbortSignal.any"));
  for (const left of [false, true]) {
    const form = new AbortController();
    const signed: Uint8Array[] = [];
    const { fetch } = routes({
      "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("confirmed", DIGEST)],
      "POST /api/presale/sponsor": [(body) => { if (left) form.abort(); return sponsor()(body); }],
      "POST /api/presale/sponsor/{r}/execute": [() => [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "success", gas_used: "1" } }]],
    });
    const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch, signal: new AbortController().signal }, press: form.signal, client, signer: sponsoredSigner(signed) }, request);
    assert.deepEqual([result.status, signed.length], left ? ["failed", 0] : ["sent", 1]);
  }
});

test("a withdrawal already on its way when the form is left is followed to its end", async () => {
  const form = new AbortController();
  const signed: Uint8Array[] = [];
  const { fetch } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("confirmed", DIGEST)],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [() => {
      form.abort();
      return [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "success", gas_used: "1" } }];
    }],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch }, press: form.signal, client, signer: sponsoredSigner(signed) }, request);
  assert.equal(result.status, "sent");
});

// Astra, 2026-12-31: a signed withdrawal went out when its form was closed while the account was looked up.
test("a signed withdrawal whose form is left before Blast is asked to send it never goes out", async () => {
  const form = new AbortController();
  const signed: Uint8Array[] = [];
  const digests: (string | null)[] = [];
  const { fetch, calls } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)], "POST /api/presale/sponsor": [sponsor()] });
  const getAccessToken = async () => {
    if (signed.length > 0) form.abort();
    return "t";
  };
  const result = await runWithdraw({ api: { getAccessToken, fetch }, press: form.signal, client, signer: sponsoredSigner(signed), onDigest: (digest) => digests.push(digest) }, request);
  assert.deepEqual(result, { status: "failed", message: "Withdrawal cancelled. Nothing was sent.", digest: null, cancelled: true });
  assert.equal(signed.length, 1);
  assert.deepEqual(calls.filter(({ path }) => path.includes("/execute")), []);
  assert.equal(digests.at(-1), null, "its receipt is let go");
});

// Astra, 2026-12-31: closing the form after a busy answer left a withdrawal that was never sent on "Sending" for good.
test("once Blast was asked to send it, leaving the form ends nothing, also while Blast is too busy", async () => {
  const signed: Uint8Array[] = [];
  const form = new AbortController();
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), (body) => transfer("confirmed", String(body.digest))(body)],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [
      () => { form.abort(); return [503, { error: { code: "service_unavailable" } }]; },
      () => [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "success", gas_used: "1" } }],
    ],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch }, press: form.signal, client, signer: sponsoredSigner(signed) }, request);
  assert.equal(result.status, "sent");
  assert.equal(calls.filter(({ path }) => path.endsWith("/execute")).length, 2);
  assert.equal(signed.length, 1);
});

test("a SUI withdrawal never takes the sponsor's gas coin", () => {
  const sui = { coinType: SUI_COIN_TYPE, atoms: 5n, recipient: RECIPIENT };
  const intent = withdrawTransaction(sui, SENDER).getData().commands.find((command) => command.$Intent)?.$Intent?.data as { type?: string } | undefined;
  assert.equal(intent?.type, SUI_COIN_TYPE);
});

test("refusal copy and the sponsored-bytes check", () => {
  assert.equal(refusalMessage({ status: "error" }), "The withdrawal could not reach Blast. Nothing was sent. Try again. Code: request_failed.");
  assert.equal(refusalMessage({ status: "refused", code: "budget_exceeded", retryAfterSeconds: 9 }), "Too many withdrawals for now. Nothing was sent. Try again later. Code: budget_exceeded.");
  assert.equal(refusalMessage({ status: "refused", code: "dry_run_failed", retryAfterSeconds: null }), "This withdrawal would fail on Sui. Check the amount. Nothing was sent. Code: dry_run_failed.");
  assert.equal(refusalMessage({ status: "refused", code: "something_new", retryAfterSeconds: null }), "The withdrawal did not go through. Nothing was sent. Code: request_failed.");
  assert.equal(readSponsoredBytes(toBase64(Uint8Array.from([1, 2, 3])), Uint8Array.from([1]), SENDER), null);
  assert.equal(readSponsoredBytes("%not base64%", Uint8Array.from([1]), SENDER), null);
});

test("malformed withdrawal sponsor bytes fail before signing", async () => {
  const signed: Uint8Array[] = [];
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null)],
    "POST /api/presale/sponsor": [() => [200, { reservation_id: "r1", transaction_bytes: "%not base64%", expires_at_ms: 9 }]],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.deepEqual(result, { status: "failed", message: "Blast returned a different transaction. Nothing was signed. Code: invalid_response.", digest: null });
  assert.deepEqual(signed, []);
  assert.equal(calls.some((call) => call.path.endsWith("/execute")), false);
});

test("an ambiguous sponsored execute keeps its digest, and a retry only settles instead of signing again", async () => {
  for (const execute of [() => { throw new Error("connection lost after submission"); }, () => [503, { error: { code: "execution_unconfirmed" } }] as [number, unknown]]) {
    const signed: Uint8Array[] = [];
    let knownDigest: string | null = null;
    const pending = (body: Record<string, unknown>) => transfer("submitted", String(body.digest))(body);
    const { fetch, calls } = routes({
      "PUT /api/social/me/transfers/{id}": [transfer("pending", null), ...Array.from({ length: 5 }, () => pending), pending, (body) => transfer("confirmed", String(body.digest))(body)],
      "POST /api/presale/sponsor": [sponsor()],
      "POST /api/presale/sponsor/{r}/execute": [execute],
    });
    const deps = { api: { getAccessToken: async () => "t", fetch }, client, signer: sponsoredSigner(signed), onDigest: (digest: string | null) => { knownDigest = digest; } };
    const first = await runWithdraw(deps, request);
    assert.equal(first.status, "pending");
    assert.equal(knownDigest, TransactionDataBuilder.getDigestFromBytes(signed[0]!));
    const unavailable = routes({ "PUT /api/social/me/transfers/{id}": [() => [503, { error: { code: "service_unavailable" } }]] });
    const interrupted = await runWithdraw({ ...deps, api: { ...deps.api, fetch: unavailable.fetch }, knownDigest }, request);
    assert.equal(interrupted.status, "pending", "an unavailable status read must keep the attempt");
    assert.equal(interrupted.digest, knownDigest);
    const retried = await runWithdraw({ ...deps, knownDigest }, request);
    assert.equal(retried.status, "sent");
    assert.equal(signed.length, 1);
    assert.equal(calls.filter((call) => call.path.endsWith("/execute")).length, 1);
  }
});

test("a page reloaded before the sponsor answers settles the withdrawal instead of sending it again", async (t) => {
  const key = "viewer|wallet|sui|reloaded";
  const stored = new Map<string, string>();
  const sessionStorage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => { stored.set(name, value); }, removeItem: (name: string) => { stored.delete(name); } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { sessionStorage } });
  t.after(() => {
    clearWithdrawReceipt(key);
    Reflect.deleteProperty(globalThis, "window");
  });
  const signed: Uint8Array[] = [];
  const executing = Promise.withResolvers<void>();
  const page = new AbortController();
  const confirmed = (body: Record<string, unknown>) => transfer("confirmed", String(body.digest))(body);
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), confirmed, confirmed],
    "POST /api/presale/sponsor": [sponsor()],
  });
  const unanswered: typeof globalThis.fetch = (path, init) => {
    if (!String(path).endsWith("/execute")) return fetch(path, init);
    executing.resolve();
    return new Promise((_resolve, reject) => page.signal.addEventListener("abort", () => reject(page.signal.reason), { once: true }));
  };
  const deps = { api: { getAccessToken: async () => "t", fetch: unanswered }, client, signer: sponsoredSigner(signed) };
  const left = runWithdraw({ ...deps, api: { ...deps.api, signal: page.signal }, onDigest: (digest) => digest && saveWithdrawReceipt(key, { requestId: REQUEST, digest }) }, request);
  await executing.promise;

  // The new page knows only what the storage kept.
  const path = "./withdraw-attempt.ts?reloaded-while-sending";
  const page2: typeof import("./withdraw-attempt.ts") = await import(path);
  const reloaded = page2.withdrawAttempt(key, null);
  const digest = TransactionDataBuilder.getDigestFromBytes(signed[0]!);
  assert.deepEqual(reloaded, { key, requestId: REQUEST, digest });
  const again = await runWithdraw({ ...deps, knownDigest: reloaded.digest }, { ...request, requestId: reloaded.requestId });
  assert.equal(again.status, "sent");
  page.abort();
  await left;
  assert.equal(signed.length, 1, "signed once, so sent once");
  assert.equal(calls.filter((call) => call.path === "/api/presale/sponsor").length, 1);
});

test("a sponsor's refusal takes the saved digest away again, before a waiting reload", async () => {
  const signed: Uint8Array[] = [];
  const order: (string | null)[] = [];
  const { fetch } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null)],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [() => {
      reloadAfterWithdrawal(() => order.push("reload"));
      return [409, { error: { code: "reservation_expired" } }];
    }],
  });
  const deps = { api: { getAccessToken: async () => "t", fetch }, client, signer: sponsoredSigner(signed), onDigest: (digest: string | null) => order.push(digest) };
  const refused = await runWithdraw(deps, request);
  assert.equal(refused.status, "failed");
  assert.equal(refused.digest, null);
  assert.deepEqual(order, [TransactionDataBuilder.getDigestFromBytes(signed[0]!), null, "reload"]);
});

/** One press after another on a withdrawal whose first send got its digest but no answer. */
function lostSend(t: TestContext, key: string, coinType = SUI_COIN_TYPE) {
  t.after(() => clearWithdrawReceipt(key));
  const signed: Uint8Array[] = [];
  const unknown = (): [number, unknown] => [503, { error: { code: "service_unavailable" } }];
  const refused = (status: number, code: string) => (): [number, unknown] => [status, { error: { code } }];
  const says = {
    node: async (): Promise<unknown> => { throw new Error("node unreachable"); },
    record: transfer("pending", null),
    reservation: refused(410, "reservation_expired"),
  };
  const asked: string[] = [];
  const executed: Uint8Array[] = [];
  const api: typeof globalThis.fetch = async (path, init) => {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    const route = String(path);
    if (route.endsWith("/execute")) {
      if (asked.push(route) === 1) throw new TypeError("Failed to fetch");
      assert.equal(route, `/api/presale/sponsor/${RESERVATION}/execute`);
    }
    // The server cannot vouch for a digest it never saw.
    const [status, answer] = route.endsWith("/execute") ? says.reservation() : route.endsWith("/sponsor") ? sponsor()(body) : body.digest ? unknown() : says.record(body);
    return Response.json(answer, { status });
  };
  const press = () => {
    const attempt = withdrawAttempt(key, { key, requestId: REQUEST, digest: null });
    return runWithdraw({
      api: { getAccessToken: async () => "t", fetch: api }, signer: sponsoredSigner(signed),
      client: { core: { ...walletClient(async ({ transaction }) => { executed.push(transaction); throw new Error("connection lost"); }).core, getTransaction: () => says.node(), getCurrentSystemState: async () => ({ systemState: { epoch: "100", epochStartTimestampMs: String(SEND_BY_MS), parameters: { epochDurationMs: "86400000" } } }) } } as unknown as ClientWithCoreApi,
      knownDigest: attempt.digest, reservation: attempt.reservation, onDigest: (digest, reservation) => rememberWithdrawDigest(attempt, digest, reservation),
    }, { ...request, coinType, requestId: attempt.requestId });
  };
  return { asked, executed, press, refused, says, signed };
}

const nodeWithout = (meta: Record<string, string>) => async () => {
  throw new TransactionError("notFound", DIGEST, { cause: new RpcError("not found", "NOT_FOUND", meta) });
};
const nodeWithoutAt = (ms: number) => nodeWithout({ "x-sui-timestamp-ms": String(ms) });
/** The last moment at which the send may still land. */
const SETTLED_MS = SEND_BY_MS + SEND_SETTLES_WITHIN_MS;

test("a withdrawal is said not sent only when Sui does not have it and its reservation ended unused", async (t) => {
  const key = "viewer|wallet|sui|never-sent";
  const { asked, press, refused, says, signed } = lostSend(t, key);
  assert.equal((await press()).status, "pending");
  assert.deepEqual(withdrawAttempt(key, null).reservation, { id: RESERVATION, sendByMs: SEND_BY_MS });

  for (const [why, node] of [
    ["an unreadable node proves nothing", says.node],
    ["Sui has it", async () => ({ $kind: "Transaction", Transaction: {} })],
    ["it may still land, or this node is behind", nodeWithoutAt(SETTLED_MS)],
    ["a node that does not say its time proves nothing", nodeWithout({})],
    ["the node may have dropped one that did land", nodeWithoutAt(SEND_BY_MS + 7 * 86_400_000 + 1)],
  ] as const) {
    says.node = node;
    assert.equal((await press()).status, "pending", why);
  }
  assert.equal(asked.length, 1, "the server is asked only once Sui does not have it");

  says.node = nodeWithoutAt(SETTLED_MS + 1);
  const unused = { record: says.record, reservation: says.reservation };
  for (const [why, answer] of [
    ["the gas pool may still hold it", { reservation: refused(504, "execution_unconfirmed") }],
    ["it ran", { reservation: () => [200, { digest: DIGEST, effects: { status: "success", gas_used: "1" } }] as [number, unknown] }],
    ["the server cannot say", { reservation: refused(503, "service_unavailable") }],
    ["the reservation is another account's", { reservation: refused(404, "not_found") }],
    ["another tab sent this request", { record: transfer("submitted", OTHER_DIGEST) }],
    ["the record is no longer waiting", { record: transfer("failed", null, "execution_failed") }],
    ["the record cannot be read", { record: refused(503, "service_unavailable") }],
  ] as const) {
    Object.assign(says, unused, answer);
    assert.equal((await press()).status, "pending", why);
  }

  Object.assign(says, unused);
  assert.deepEqual(await press(), {
    status: "failed", message: "This withdrawal was not sent. Your coins did not move. Press again to send it.", digest: null, neverSent: true,
  });
  assert.equal(signed.length, 1, "asking never signs");
});

// Astra, 2026-12-31: the signed bytes of a withdrawal that Blast turned away made its record say sent, so it stayed on "Sending" for good.
// Astra, 2026-12-31: `service_unavailable` is also what the website's relay says when the backend's answer was lost, so it proves nothing.
for (const [why, answers, vouched] of [
  ["Blast has no room three times", ["busy", "busy", "busy"], false],
  ["Blast has no room, and then the reservation is over", ["busy", "reservation_expired"], false],
  ["the sign-in can't be read", ["no token"], false],
  ["Blast has no room, and then the sign-in can't be read", ["busy", "no token"], false],
  ["Blast can't check the sign-in", ["identity_unavailable"], false],
  ["Blast's answer is lost behind the website, and then the sign-in can't be read", ["service_unavailable", "no token"], true],
  ["Blast's answer is lost behind the website, and then Blast can't check the sign-in", ["service_unavailable", "identity_unavailable"], true],
  ["Blast has no room, and then the answer is lost", ["busy", "lost"], true],
  ["Blast has no room, and then its answer is lost behind the website", ["busy", "service_unavailable", "busy"], true],
  ["Blast's answer is lost behind the website three times", ["service_unavailable", "service_unavailable", "service_unavailable"], true],
  ["Blast's answer is lost behind the website, and then it has no room", ["service_unavailable", "busy", "busy"], true],
  ["Blast's answer is lost behind the website, and then the reservation is over", ["service_unavailable", "reservation_expired"], true],
] as const) {
  test(`when ${why}, the signed bytes ${vouched ? "go" : "do not go"} to the server with the digest`, async (t) => {
    const key = `viewer|wallet|sui|${why}`;
    t.after(() => clearWithdrawReceipt(key));
    const signed: Uint8Array[] = [];
    const left: string[] = [...answers];
    // Privy answers again for the call after it.
    const getAccessToken = async () => {
      if (signed.length === 0 || left[0] !== "no token") return "t";
      left.shift();
      throw new Error("Privy is down");
    };
    let status = "pending";
    let digest: string | null = null;
    const api: typeof globalThis.fetch = async (path, init) => {
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      if (String(path).endsWith("/execute")) {
        const code = left.shift() ?? "reservation_expired";
        if (code === "lost") throw new TypeError("Failed to fetch");
        return Response.json({ error: { code } }, { status: code === "reservation_expired" ? 410 : 503 });
      }
      if (String(path).endsWith("/sponsor")) return Response.json(sponsor()(body)[1]);
      // As the server does: the signed bytes vouch for a digest that Sui does not have, and then its record says sent.
      if (body.transaction_bytes) [status, digest] = ["submitted", String(body.digest)];
      else if (body.digest && digest === null) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      const [code, answer] = transfer(status, digest)(body);
      return Response.json(answer, { status: code });
    };
    const press = () => {
      const attempt = withdrawAttempt(key, { key, requestId: REQUEST, digest: null });
      return runWithdraw({
        api: { getAccessToken, fetch: api }, signer: sponsoredSigner(signed), knownDigest: attempt.digest, reservation: attempt.reservation,
        client: { core: { ...client.core, getTransaction: nodeWithoutAt(SETTLED_MS + 1) } } as unknown as ClientWithCoreApi,
        onDigest: (sent, reservation) => rememberWithdrawDigest(attempt, sent, reservation),
      }, request);
    };
    const sent = await press();
    assert.equal(digest !== null, vouched);
    if (!vouched) {
      // Blast refused it, so nothing is left to check, and the next press starts anew.
      assert.deepEqual([sent.status, sent.digest, withdrawAttempt(key, null).digest], ["failed", null, null]);
      assert.match(sent.status === "failed" ? sent.message : "", /Nothing was sent\./);
      return;
    }
    assert.equal(sent.status, "pending");
    const checked = await press();
    assert.equal(checked.status, "pending");
    assert.equal(signed.length, 1);
  });
}

for (const [why, coinType, saved] of [
  ["a receipt saved before reservations were kept", SUI_COIN_TYPE, { requestId: REQUEST, digest: DIGEST }],
  ["native USDC, which Blast's gas never sends", USDC_COIN_TYPE, null],
] as const) {
  test(`${why} stays pending however long Sui does not have it`, async (t) => {
    const key = `viewer|wallet|${why}`;
    const { asked, executed, press, says } = lostSend(t, key, coinType);
    if (saved) saveWithdrawReceipt(key, saved);
    else assert.equal((await press()).status, "pending");
    assert.ok(withdrawAttempt(key, null).digest);
    // Five days later the bytes of a USDC transfer can no longer run, but one answer of one node does not prove that they never did.
    for (const ms of [SETTLED_MS + 1, SEND_BY_MS + 5 * 86_400_000]) {
      says.node = nodeWithout({ "x-sui-timestamp-ms": String(ms), "x-sui-epoch": "105", "x-sui-lowest-available-checkpoint": "1" });
      assert.equal((await press()).status, "pending");
    }
    assert.deepEqual(asked, [], "there is no reservation to ask about");
    assert.equal(executed.length, saved ? 0 : 1, "nothing is sent again");
  });
}

// Astra, 2026-12-31: asked without them, the server spent the one good answer of its node on whose digest it was.
test("after a send whose answer was lost, the server gets the signed bytes with the digest", async () => {
  const signed: Uint8Array[] = [];
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), (body) => transfer("confirmed", String(body.digest))(body)],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [() => { throw new TypeError("Failed to fetch"); }],
  });
  const result = await runWithdraw({ api: { getAccessToken: async () => "t", fetch }, client, signer: sponsoredSigner(signed) }, request);
  assert.equal(result.status, "sent");
  assert.equal(calls.at(-1)!.body!.transaction_bytes, toBase64(signed[0]!));
});

test("a press continues the send that got its digest after this form opened", (t) => {
  const key = "viewer|wallet|sui|1|friend";
  t.after(() => clearWithdrawReceipt(key));
  const opened = withdrawAttempt(key, null);
  assert.equal(opened.digest, null);
  assert.deepEqual(withdrawAttempt(key, opened), opened, "with nothing saved, a retry keeps its request");
  saveWithdrawReceipt(key, { requestId: REQUEST, digest: DIGEST });
  assert.deepEqual(withdrawAttempt(key, opened), { key, requestId: REQUEST, digest: DIGEST });
  assert.notEqual(withdrawAttempt("viewer|wallet|sui|2|friend", opened).requestId, opened.requestId, "another amount is another withdrawal");
});

test("a sponsored send whose reply cannot be read keeps its digest, and a retry never signs again", async () => {
  const signed: Uint8Array[] = [];
  let knownDigest: string | null = null;
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), ...Array.from({ length: 3 }, () => (body: Record<string, unknown>) => transfer("confirmed", String(body.digest))(body))],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [() => [200, {}]],
  });
  const unreadable = (async (path: string, init: RequestInit) => {
    const response = await fetch(path, init);
    if (path.endsWith("/execute")) Object.defineProperty(response, "headers", { get() { throw new Error("unreadable reply"); } });
    return response;
  }) as typeof globalThis.fetch;
  const deps = { api: { getAccessToken: async () => "t", fetch: unreadable }, client, signer: sponsoredSigner(signed), onDigest: (digest: string | null) => { knownDigest = digest; } };
  assert.equal((await runWithdraw(deps, request)).status, "sent", "the server settles the digest it was sent with");
  assert.equal(knownDigest, TransactionDataBuilder.getDigestFromBytes(signed[0]!));
  assert.equal((await runWithdraw({ ...deps, knownDigest }, request)).status, "sent");
  assert.equal(signed.length, 1);
  assert.equal(calls.filter((call) => call.path.endsWith("/execute")).length, 1);
});

for (const failure of ["changed bytes", "User rejected", "private wallet failure"] as const) {
  test(`a wallet session's USDC withdrawal ${failure} stops before submission`, async () => {
    const { fetch } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null)] });
    let submitted = 0;
    let digests = 0;
    const signer = walletSession(async () => {
      if (failure === "changed bytes") return { bytes: "AAAA", signature: "AAAA" };
      throw new Error(failure);
    });
    const result = await runWithdraw({ api: { getAccessToken: async () => null, fetch }, client: walletClient(async () => { submitted += 1; return { $kind: "Transaction" }; }), signer, onDigest: () => { digests += 1; } }, { ...request, coinType: USDC_COIN_TYPE });
    assert.equal(result.status, "failed");
    if (result.status === "failed") {
      // A cancel is calm and carries no code; a failure carries its code.
      if (failure === "User rejected") assert.equal(result.message, "Withdrawal cancelled. Nothing was sent.");
      else assert.match(result.message, /Code: (invalid_response|sign_failed)\./);
      assert.doesNotMatch(result.message, /private wallet failure/);
    }
    assert.equal(result.digest, null);
    assert.equal(submitted, 0);
    assert.equal(digests, 0);
  });
}


// The SDK answers `FailedTransaction` exactly when the status is unsuccessful.
test("a direct USDC execution reports an unsuccessful transaction as failed", async () => {
  const { fetch } = routes({ "PUT /api/social/me/transfers/{id}": [transfer("pending", null), (body) => transfer("failed", String(body.digest), "execution_failed")(body)] });
  const signer = walletSession(async (bytes) => ({ bytes: toBase64(bytes), signature: "AAAA" }));
  let knownDigest: string | null = null;
  const result = await runWithdraw({ api: { getAccessToken: async () => null, fetch }, client: walletClient(async () => ({ $kind: "FailedTransaction", FailedTransaction: { status: { success: false, error: { message: "private chain payload" } } } })), signer, onDigest: (digest) => { knownDigest = digest; } }, { ...request, coinType: USDC_COIN_TYPE });
  assert.equal(result.status, "failed");
  assert.equal(result.digest, knownDigest);
  assert.ok(knownDigest);
  if (result.status === "failed") {
    assert.match(result.message, /Your coins did not move\. Code: execution_failed\./);
    assert.doesNotMatch(result.message, /private chain payload/);
  }
});

test("replacing a wallet during sponsored execution blocks new sends and retains the first receipt before reload", async () => {
  const account = new AbortController();
  const signed: Uint8Array[] = [];
  const order: (string | null)[] = [];
  const { fetch, calls } = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null), transfer("confirmed", DIGEST)],
    "POST /api/presale/sponsor": [sponsor()],
    "POST /api/presale/sponsor/{r}/execute": [() => {
      account.abort();
      reloadAfterWithdrawal(() => order.push("reload"));
      assert.deepEqual(order, []);
      return [200, { digest: TransactionDataBuilder.getDigestFromBytes(signed[0]!), effects: { status: "success", gas_used: "1" } }];
    }],
  });
  const deps = {
    api: { signal: account.signal, getAccessToken: async () => "t", fetch }, client,
    signer: sponsoredSigner(signed), onDigest: (digest: string | null) => order.push(digest),
  };
  const result = await runWithdraw(deps, request);
  assert.equal(result.status, "pending");
  assert.equal(calls.filter(({ method }) => method === "PUT").length, 1, "no settlement request under the replacement wallet");
  assert.deepEqual(order, [TransactionDataBuilder.getDigestFromBytes(signed[0]!), "reload"]);
  const previousCalls = calls.length;
  assert.equal((await runWithdraw(deps, request)).status, "failed");
  assert.equal((await runWithdraw({ ...deps, knownDigest: DIGEST }, request)).status, "pending");
  assert.equal(calls.length, previousCalls);
});

test("a wallet switch aborts a stalled sponsor execute and keeps its digest for the original wallet", async () => {
  const account = new AbortController();
  const executing = Promise.withResolvers<void>();
  const signed: Uint8Array[] = [];
  const order: (string | null)[] = [];
  const scripted = routes({
    "PUT /api/social/me/transfers/{id}": [transfer("pending", null)],
    "POST /api/presale/sponsor": [sponsor()],
  });
  const fetch: typeof globalThis.fetch = async (path, init) => {
    if (!String(path).endsWith("/execute")) return scripted.fetch(path, init);
    assert.equal(init?.signal, account.signal);
    executing.resolve();
    return new Promise((_resolve, reject) => {
      account.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
  };
  const pending = runWithdraw({
    api: { signal: account.signal, getAccessToken: async () => "t", fetch }, client,
    signer: sponsoredSigner(signed), onDigest: (digest) => order.push(digest),
  }, request);
  await executing.promise;
  account.abort();
  reloadAfterWithdrawal(() => order.push("reload"));
  const result = await pending;
  const digest = TransactionDataBuilder.getDigestFromBytes(signed[0]!);
  assert.deepEqual(order, [digest, "reload"]);
  assert.deepEqual(result, { status: "pending", digest, transfer: null });
});
