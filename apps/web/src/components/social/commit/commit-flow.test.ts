import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock, type TestContext } from "node:test";
import { fastTimeouts } from "../../../../test/fixtures/social/fast-timeouts.ts";
import { INTENT_REGISTER_TIMEOUT_MS } from "@blast/core/web/contracts/intents.ts";
/** What another tab does right after this one has read something. */
let afterRead: ((key: string) => void) | null = null;
/** What the tabs of one browser share. No tab is ever told what another one wrote. */
const stored: Record<string, string> = Object.create({
  getItem: (key: string) => {
    const value = stored[key] ?? null;
    afterRead?.(key);
    return value;
  },
  setItem: (key: string, value: string) => { stored[key] = value; },
  removeItem: (key: string) => { delete stored[key]; },
});
Object.assign(globalThis, { window: { localStorage: stored } });
beforeEach(() => fastTimeouts());
afterEach(() => {
  mock.restoreAll();
  // Each test starts with no buy the browser still remembers.
  for (const { digest } of couldRepeat(PLACE, "buy")) dropOpenTrade(PLACE, digest);
  for (const key of Object.keys(stored)) delete stored[key];
});

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { commitOffLine, type SocialCommitBuild } from "@blast/core/modules/social/contracts/commit.ts";
import type { CommitSale } from "@blast/core/modules/social/commit/quote.ts";

import {
  COMMIT_BALANCE_CHANGED,
  COMMIT_BYTES_CHANGED,
  COMMIT_LAST_LANDED,
  COMMIT_SALE_NOT_ON_SUI,
  COMMIT_SIGNATURE_REFUSED,
  COMMIT_SUI_UNREACHABLE,
  COMMIT_WALLET_BYTES_CHANGED,
  COMMIT_WALLET_NOT_READY,
  commitBuildRefusalMessage,
  commitRefusalMessage,
  runCommit,
  type CommitPhase,
  type CommitRequest,
} from "./commit-flow";
import { couldRepeat, dropOpenTrade, keepOpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
import type { SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";
import { sponsoredWalletSigner } from "#web/lib/sui-signing.ts";
import { fetchViewerEntry, isSocialCommitBuild, registerIntentWithin } from "./commit-client";
import { runCommitFor } from "./commit-run";

/**
 * One blast end to end, with a mock transport (the commit route, the sponsor
 * and the intents route stubbed) and a mock signer (T-024-AC-3 / AC-096,
 * T-028-AC-5 / AC-092). The commit route itself is tested over Postgres in
 * `modules/social/commit/commits.integration.test.ts`.
 *
 * What it proves, and what nothing else can:
 *
 * - the browser builds nothing against the deployment: it asks
 *   `POST /api/social/me/commits` first, and signs only what that answered
 *   (sponsored: Blast pays the fee for every wallet);
 * - every refusal of the route is a named line, and nothing is sponsored,
 *   signed or executed after one;
 * - the intent is registered **after the digest is known and before execute**;
 * - a registration that hangs delays the execute by at most the published
 *   ceiling, and a `500` or a network failure does not stop it at all;
 * - a refused signature executes nothing;
 * - nothing is sponsored, signed or executed while blasting is off.
 */

const SENDER = `0x${"a1".repeat(32)}`;
const PRESALE = `0x${"ab".repeat(32)}`;
const PLACE = { coin: PRESALE, address: SENDER };
const USDC_TYPE = `0x${"db".repeat(32)}::usdc::USDC`;

/** A transaction that resolves entirely offline: it moves the gas coin to the sender. */
async function offlineCommit(budget = 10_000_000): Promise<Readonly<{ kind: Uint8Array; full: Uint8Array }>> {
  const transaction = new Transaction();
  transaction.setSender(SENDER);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(budget);
  transaction.setGasPayment([{ objectId: `0x${"11".repeat(32)}`, version: "7", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.transferObjects([transaction.gas], transaction.pure.address(SENDER));
  const kind = await transaction.build({ onlyTransactionKind: true });
  const full = await transaction.build();
  return { kind, full };
}

type Call = Readonly<{ path: string; body: unknown; authorization: string | null; credentials: string | undefined }>;

/** The calls a blast makes, recorded in order, with per-path answers. */
function transport(answers: Readonly<Record<string, () => Promise<Response>>>) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    calls.push({
      path,
      body: init?.body ? JSON.parse(String(init.body)) : null,
      authorization: new Headers(init?.headers).get("authorization"),
      credentials: init?.credentials,
    });
    const key = Object.keys(answers).find((candidate) => path.startsWith(candidate));
    if (!key) throw new Error(`no answer for ${path}`);
    return answers[key]!();
  }) as typeof globalThis.fetch;
  return { calls, fetcher, paths: () => calls.map((call) => call.path) };
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

const COMMITS = "/api/social/me/commits";
const INTENT = "/api/social/intents";
const SPONSOR = "/api/presale/sponsor";

/** The commit route's answer: the server's kind for the Blast wallet. */
function built(kind: Uint8Array, over: Partial<SocialCommitBuild> = {}): SocialCommitBuild {
  return {
    presale_id: PRESALE,
    sender: SENDER,
    fee: "sponsored",
    route: "open",
    quote_type: USDC_TYPE,
    amount: "50000000",
    transaction_kind_bytes: toBase64(kind),
    ...over,
  };
}

/** What the panel hands the flow for $50 of a USDC sale. */
const ORDER: CommitRequest["order"] = { payWith: "QUOTE", amount: "50000000" };

test("the server builds: the sponsored path asks the commit route, sponsors its kind, verifies, registers the digest, signs, then executes", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const order: string[] = [];
  const { fetcher, paths, calls } = transport({
    [COMMITS]: () => {
      order.push("build");
      return json(built(kind));
    },
    [`${SPONSOR}/`]: () => {
      order.push("execute");
      return json({ digest, effects: { status: "success", gas_used: "1000" } });
    },
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => {
      order.push("intent");
      return json({ status: "recorded", why: "accepted" }, 201);
    },
  });
  const phases: CommitPhase[] = [];
  const signer: SponsoredSigner = {
    fee: "sponsored",
    address: SENDER,
    signTransaction: async () => {
      order.push("sign");
      return "sig";
    },
  };
  const result = await runCommit(
    { api: { getAccessToken: async () => null, fetch: fetcher }, signer, onPhase: (phase) => phases.push(phase) },
    { presaleId: PRESALE, order: ORDER, sourceEntryId: "a:12:0:0:0", why: "Great team, real product." },
  );
  assert.deepEqual(result, { status: "sent", digest, amount: "50000000", why: "accepted", registered: true });
  // The whole point of T-024: the registration is between the digest and the
  // signature, so the social layer knows the digest before the chain can.
  assert.deepEqual(order, ["build", "intent", "sign", "execute"]);
  assert.deepEqual(paths(), [COMMITS, SPONSOR, INTENT, `${SPONSOR}/r1/execute`]);
  assert.deepEqual(phases, ["preparing", "signing", "executing"]);
  // The route was asked for the commit, and the sponsor was given exactly the kind it answered.
  assert.deepEqual(calls[0]!.body, { presale_id: PRESALE, pay_with: "QUOTE", amount: "50000000" });
  assert.deepEqual(calls[1]!.body, { sender: SENDER, presale_id: PRESALE, transaction_kind_bytes: toBase64(kind), intent: "commit" });
  // Through the session helper: no Authorization without a token, the cookie (same-origin) instead (OA-16).
  assert.deepEqual(calls.map((call) => [call.authorization, call.credentials]), calls.map(() => [null, "same-origin"]));
});

test("a swap-and-commit the server already sponsored is verified, registered, signed and executed without asking the sponsor again", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, paths, calls } = transport({
    [COMMITS]: () => json(built(kind, { sponsored: { reservation_id: "r9", transaction_bytes: toBase64(full), expires_at_ms: 1 } })),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1000" } }),
    [SPONSOR]: () => { throw new Error("the public sponsor route admits no aggregator route"); },
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  });
  const signed: Uint8Array[] = [];
  const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async (bytes: Uint8Array) => { signed.push(bytes); return "sig"; } };
  const result = await runCommit(
    { api: { getAccessToken: async () => null, fetch: fetcher }, signer },
    { presaleId: PRESALE, order: { payWith: "QUOTE", amount: "50000000", swapQuoteId: "sealed-quote" } },
  );
  assert.equal(result.status, "sent");
  assert.deepEqual(paths(), [COMMITS, INTENT, `${SPONSOR}/r9/execute`]);
  assert.equal((calls[0]!.body as { swap_quote_id?: string }).swap_quote_id, "sealed-quote");
  assert.deepEqual(signed.map((bytes) => toBase64(bytes)), [toBase64(full)]);

  // The same kind sponsored for another sender is never signed or executed.
  const stranger = Transaction.fromKind(kind);
  stranger.setSender(`0x${"c3".repeat(32)}`);
  stranger.setGasPrice(1_000);
  stranger.setGasBudget(10_000_000);
  stranger.setGasPayment([{ objectId: `0x${"11".repeat(32)}`, version: "7", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  const foreign = await stranger.build();
  const changed = transport({
    [COMMITS]: () => json(built(kind, { sponsored: { reservation_id: "r9", transaction_bytes: toBase64(foreign), expires_at_ms: 1 } })),
    [`${SPONSOR}/`]: () => { throw new Error("never executed"); },
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  });
  const refused = await runCommit(
    { api: { getAccessToken: async () => null, fetch: changed.fetcher }, signer },
    { presaleId: PRESALE, order: { payWith: "QUOTE", amount: "50000000", swapQuoteId: "sealed-quote" } },
  );
  assert.equal(refused.status, "failed");
  assert.deepEqual(changed.paths(), [COMMITS]);
  assert.equal(signed.length, 1);
});

test("T-024-AC-3: the registered intent carries the digest, the sale, the source item, the why, and what the server built", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, calls } = transport({
    [COMMITS]: () => json(built(kind)),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => json({ status: "recorded", why: "why_has_link" }, 201),
  });
  const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" };
  const result = await runCommit(
    { api: { getAccessToken: async () => "tok", fetch: fetcher }, signer },
    { presaleId: PRESALE, order: ORDER, sourceEntryId: "a:12:0:0:0", why: "see blast.fun", usdValue: "50.00" },
  );
  const intent = calls.find((call) => call.path === INTENT);
  assert.deepEqual(intent?.body, {
    action: "commit",
    presale_id: PRESALE,
    tx_digest: digest,
    transaction_bytes: toBase64(full),
    source_entry_id: "a:12:0:0:0",
    why: "see blast.fun",
    quote_type: USDC_TYPE,
    quote_amount: "50000000",
    usd_value: "50.00",
  });
  // A refused why is reported back and the commit still went through.
  assert.deepEqual(result, { status: "sent", digest, amount: "50000000", why: "why_has_link", registered: true });
  // A Privy token goes as the session helper's Bearer, never one built here (OA-16).
  assert.ok(calls.every((call) => call.authorization === "Bearer tok"));
});

test("T-024/R3-27: every commit registers, carrying the server's log facts, and an absent field is never invented", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const answers = {
    [COMMITS]: () => json(built(kind, { amount: "25000000" })),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  };
  const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" };
  // No why (a blank one is none), no source and no dollar value: the registration is still made,
  // because it is also the commit's transaction-log row (R3-27), with the coin and atoms the server built.
  const bare = transport(answers);
  const sent = await runCommit(
    { api: { getAccessToken: async () => null, fetch: bare.fetcher }, signer },
    { presaleId: PRESALE, order: { payWith: "QUOTE", amount: "25000000" }, why: "   " },
  );
  assert.deepEqual(sent, { status: "sent", digest, amount: "25000000", why: null, registered: true });
  assert.deepEqual(bare.paths(), [COMMITS, SPONSOR, INTENT, `${SPONSOR}/r1/execute`]);
  assert.deepEqual(bare.calls.find((call) => call.path === INTENT)?.body, {
    action: "commit",
    presale_id: PRESALE,
    tx_digest: digest,
    transaction_bytes: toBase64(full),
    quote_type: USDC_TYPE,
    quote_amount: "25000000",
  });
});

test("T-024-AC-3 (AC-096): a registration that hangs delays the execute by at most its ceiling", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  let release!: () => void;
  const hang = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { fetcher } = transport({
    [COMMITS]: () => json(built(kind)),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: async () => {
      await hang;
      return new Response("{}", { status: 200 });
    },
  });
  const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" };
  const started = Date.now();
  const waits: number[] = [];
  fastTimeouts((ms) => waits.push(ms));
  try {
    const result = await runCommit(
      { api: { getAccessToken: async () => null, fetch: fetcher }, signer },
      { presaleId: PRESALE, order: ORDER, why: "waited" },
    );
    const elapsed = Date.now() - started;
    // It went through, with nothing claimed about the intent.
    assert.deepEqual(result, { status: "sent", digest, amount: "50000000", why: null, registered: false });
    assert.deepEqual(waits, [INTENT_REGISTER_TIMEOUT_MS]);
    assert.ok(elapsed < 2_000, `the commit waited ${elapsed} ms for a bounded registration`);
  } finally {
    release();
  }
});

test("T-024-AC-3 (AC-096): a 500, a malformed answer and a thrown request all still execute", async () => {
  for (const answer of [
    () => json({ error: { code: "service_unavailable", message: "x" } }, 500),
    () => json({ status: "weird" }, 201),
    () => Promise.reject(new Error("network down")),
  ]) {
    const { kind, full } = await offlineCommit();
    const digest = TransactionDataBuilder.getDigestFromBytes(full);
    const { fetcher, paths } = transport({
      [COMMITS]: () => json(built(kind)),
      [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
      [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
      [INTENT]: answer,
    });
    const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" };
    const result = await runCommit(
      { api: { getAccessToken: async () => null, fetch: fetcher }, signer },
      { presaleId: PRESALE, order: ORDER, why: "x" },
    );
    assert.deepEqual(result, { status: "sent", digest, amount: "50000000", why: null, registered: false });
    assert.ok(paths().includes(`${SPONSOR}/r1/execute`));
  }
});

test("T-028-AC-5 (AC-092): a refused signature executes nothing, and nothing is asked for or built while blasting is off", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, paths } = transport({
    [COMMITS]: () => json(built(kind)),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  });
  const refuse: SponsoredSigner = {
    fee: "sponsored",
    address: SENDER,
    signTransaction: () => Promise.reject(Object.assign(new Error("User rejected the request"), { code: 4001 })),
  };
  const refused = await runCommit(
    { api: { getAccessToken: async () => null, fetch: fetcher }, signer: refuse },
    { presaleId: PRESALE, order: ORDER },
  );
  assert.deepEqual(refused, { status: "refused", message: COMMIT_SIGNATURE_REFUSED, cancelled: true });
  assert.ok(!paths().some((path) => path.endsWith("/execute")), "nothing executed");

  const account = new AbortController();
  const switched = await runCommit(
    {
      api: { getAccessToken: async () => null, fetch: fetcher, signal: account.signal },
      signer: { ...refuse, signTransaction: async () => { account.abort(); return "late signature"; } },
    },
    { presaleId: PRESALE, order: ORDER },
  );
  assert.equal(account.signal.aborted, true);
  assert.equal(switched.status, "refused");
  assert.ok(!paths().some((path) => path.endsWith("/execute")), "a late approval cannot execute");

  // Blasting off: not one call (not even the build), not one signature.
  const quiet = transport({});
  let signed = 0;
  const blocked = await runCommit(
    {
      api: { getAccessToken: async () => null, fetch: quiet.fetcher },
      signer: { fee: "sponsored", address: SENDER, signTransaction: async () => ((signed += 1), "sig") },
      blockers: ["presale_not_deployed"],
    },
    { presaleId: PRESALE, order: ORDER },
  );
  assert.deepEqual(blocked, { status: "blocked", reasons: ["presale_not_deployed"] });
  assert.deepEqual(quiet.paths(), []);
  assert.equal(signed, 0);
});

test("the server builds: every refusal of the commit route is a named line, and nothing is sponsored, signed or executed after it", async () => {
  const cases: [() => Promise<Response>, string][] = [
    // No PRESALE_DEPLOYMENT_MANIFEST naming a mainnet package on the server: the dialog's own off line, no crash.
    [() => json({ error: { code: "commit_unavailable", message: "x", reasons: ["presale_not_deployed"] } }, 409), `${commitOffLine(["presale_not_deployed"])} Code: commit_unavailable.`],
    [() => json({ error: { code: "insufficient_balance", message: "x" } }, 409), `${COMMIT_BALANCE_CHANGED} Code: insufficient_balance.`],
    [() => json({ error: { code: "not_found", message: "x" } }, 404), `${COMMIT_SALE_NOT_ON_SUI} Code: not_found.`],
    [() => json({ error: { code: "service_unavailable", message: "x" } }, 503), `${COMMIT_SUI_UNREACHABLE} Code: service_unavailable.`],
    [() => json({ error: { code: "blast_wallet_missing", message: "x" } }, 409), `${COMMIT_WALLET_NOT_READY} Code: blast_wallet_missing.`],
    [() => json({ error: { code: "rate_limited", message: "x" } }, 429), "Too many buys for now. Nothing was sent. Try again later. Code: rate_limited."],
    [() => json({ error: { code: "unauthorized", message: "x" } }, 401), "Sign in again to buy. Code: unauthorized."],
    [() => json({ error: { code: "invalid_request", message: "x" } }, 400), "That didn’t go through. Nothing was sent. Code: invalid_request."],
    [() => json({ presale_id: PRESALE }), "Your buy could not reach Blast. Nothing was sent. Try again. Code: invalid_response."],
    [() => Promise.reject(new TypeError("network down")), "Your buy could not reach Blast. Nothing was sent. Try again. Code: network_unavailable."],
  ];
  for (const [answer, message] of cases) {
    const { fetcher, paths } = transport({ [COMMITS]: answer });
    let signed = 0;
    const result = await runCommit(
      {
        api: { getAccessToken: async () => null, fetch: fetcher },
        signer: { fee: "sponsored", address: SENDER, signTransaction: async () => ((signed += 1), "sig") },
      },
      { presaleId: PRESALE, order: ORDER },
    );
    assert.deepEqual(result, { status: "failed", message, digest: null, ...(message.includes("insufficient_balance") && { code: "insufficient_balance" }) });
    assert.deepEqual(paths(), [COMMITS]);
    assert.equal(signed, 0);
  }
  // The route's own codes keep the sentences the browser's build used to say; the rest are the flow's.
  assert.equal(commitBuildRefusalMessage({ status: "refused", code: "deployment_unavailable", retryAfterSeconds: null }), "Buying is paused for a moment. Nothing was sent. Try again soon. Code: deployment_unavailable.");
  assert.equal(commitBuildRefusalMessage({ status: "refused", code: "commit_unavailable", retryAfterSeconds: null, reasons: ["swap_unavailable"] }), "A swap into this sale’s coin is unavailable or the quote changed. Refresh the quote or pay with the coin it raises in. Code: commit_unavailable.");
});

test("the server builds: a commit built for another wallet or another sale is never signed", async () => {
  const { kind } = await offlineCommit();
  for (const over of [{ sender: `0x${"b2".repeat(32)}` }, { presale_id: `0x${"cd".repeat(32)}` }]) {
    const { fetcher, paths } = transport({ [COMMITS]: () => json(built(kind, over)) });
    let signed = 0;
    const result = await runCommit(
      {
        api: { getAccessToken: async () => null, fetch: fetcher },
        signer: { fee: "sponsored", address: SENDER, signTransaction: async () => ((signed += 1), "sig") },
      },
      { presaleId: PRESALE, order: ORDER },
    );
    assert.deepEqual(result, { status: "failed", message: `${COMMIT_WALLET_NOT_READY} Code: request_failed.`, digest: null });
    assert.deepEqual(paths(), [COMMITS]);
    assert.equal(signed, 0);
  }
  // A well-formed answer is everything the flow reads; anything else is not a commit to sign.
  assert.ok(isSocialCommitBuild(built(kind)));
  for (const broken of [{ sender: "0x1" }, { fee: "free" }, { route: "private" }, { amount: "0" }, { transaction_kind_bytes: "not base64!" }, { quote_type: "USDC" }]) {
    assert.equal(isSocialCommitBuild({ ...built(kind), ...broken }), false, JSON.stringify(broken));
  }
});

test("T-028: bytes the sponsor or the wallet changed are never sent", async () => {
  const { kind, full } = await offlineCommit();
  // A different gas budget makes different bytes with the same commands.
  const other = await offlineCommit(20_000_000);
  const { fetcher, paths } = transport({
    [COMMITS]: () => json(built(kind)),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(other.kind), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
  });
  const sponsored = await runCommit(
    {
      api: { getAccessToken: async () => null, fetch: fetcher },
      signer: { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" },
    },
    { presaleId: PRESALE, order: ORDER },
  );
  assert.deepEqual(sponsored, { status: "failed", message: `${COMMIT_BYTES_CHANGED} Code: invalid_response.`, digest: null });
  assert.deepEqual(paths(), [COMMITS, SPONSOR]);

  // A wallet session signs the sponsor's bytes; a wallet that signs other bytes sends nothing.
  const { fetcher: walletFetcher, paths: walletPaths } = transport({
    [COMMITS]: () => json(built(kind)),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  });
  const wallet = await runCommit(
    {
      api: { getAccessToken: async () => null, fetch: walletFetcher },
      signer: sponsoredWalletSigner({ fee: "wallet", address: SENDER, signTransaction: async () => ({ bytes: toBase64(other.full), signature: "sig" }) }),
    },
    { presaleId: PRESALE, order: ORDER },
  );
  assert.deepEqual(wallet, { status: "failed", message: `${COMMIT_WALLET_BYTES_CHANGED} Code: invalid_response.`, digest: null });
  assert.ok(!walletPaths().some((path) => path.endsWith("/execute")), "nothing executed");
});

test("T-028: a failed execute says what happened to the money, and every refusal has words", () => {
  assert.equal(commitRefusalMessage({ status: "error" }), "Your buy could not reach Blast. Nothing was sent. Try again. Code: request_failed.");
  for (const code of ["deployment_unavailable", "deployment_mismatch", "pool_unavailable", "service_unavailable", "identity_unavailable"]) {
    assert.equal(commitRefusalMessage({ status: "refused", code, retryAfterSeconds: null }), `Buying is paused for a moment. Nothing was sent. Try again soon. Code: ${code}.`);
  }
  assert.equal(commitRefusalMessage({ status: "refused", code: "not_eligible", retryAfterSeconds: null }), "You’re not on this sale’s allowlist. Nothing was sent. Code: not_eligible.");
  assert.equal(commitRefusalMessage({ status: "refused", code: "rate_limited", retryAfterSeconds: 30 }), "Too many buys for now. Nothing was sent. Try again later. Code: rate_limited.");
  assert.equal(commitRefusalMessage({ status: "refused", code: "who_knows", retryAfterSeconds: null }), "That didn’t go through. Nothing was sent. Code: request_failed.");
});

test("row 249: a second buy that is held back says when it may go, on the trader's own clock", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 24, 14, 20, 30) });
  const held = (retryAfterSeconds: number | null) => commitRefusalMessage({ status: "refused", code: "payment_pending", retryAfterSeconds });
  assert.match(held(690), /^Your last buy is not confirmed yet\. Try again at 14:32\. /);
  assert.match(held(691), /^Your last buy is not confirmed yet\. Try again at 14:33\. /, "never a minute too early");
  assert.match(held(null), /^Your last buy is not confirmed yet\. Try again in a few minutes\. /);
});

test("T-024-AC-3 (AC-096): the registration helper never throws and never waits past its ceiling", async () => {
  const slow = { getAccessToken: async () => null, fetch: (() => new Promise<Response>(() => undefined)) as typeof globalThis.fetch };
  const started = Date.now();
  assert.equal(await registerIntentWithin(slow, { presaleId: PRESALE, digest: "d" }), null);
  assert.ok(Date.now() - started < 2_000);
  const broken = { getAccessToken: async () => null, fetch: (() => Promise.reject(new Error("x"))) as typeof globalThis.fetch };
  assert.equal(await registerIntentWithin(broken, { presaleId: PRESALE, digest: "d" }), null);
  const thrown = {
    getAccessToken: () => Promise.reject(new Error("no token")),
    fetch: (() => Promise.reject(new Error("never called"))) as typeof globalThis.fetch,
  };
  assert.equal(await registerIntentWithin(thrown, { presaleId: PRESALE, digest: "d" }), null);
});

const MERIDIAN: CommitSale = {
  presaleId: PRESALE,
  name: "Meridian",
  symbol: "MRDN",
  lifecycle: "open",
  endMs: Number.MAX_SAFE_INTEGER,
  quoteCoin: "USDC",
  minCommitment: null,
  walletCap: null,
  allowlisted: true,
  raised: 0,
  target: 1,
  presalePrice: null,
};

test("T-028: an allowlisted sale without the wallet's leaf asks for and signs nothing", async () => {
  const quiet = transport({});
  const result = await runCommitFor({
    api: { getAccessToken: async () => null, fetch: quiet.fetcher },
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => "" },
    blockers: [],
    sale: MERIDIAN,
    input: { payWith: "USDC", pay: 50, usd: 50, quote: 50, why: "" },
    sourceEntryId: null,
    allowlist: null,
  });
  // The open route would abort on chain; without a leaf nothing is attempted.
  assert.deepEqual(result, { status: "failed", message: "You’re not on this sale’s allowlist. Nothing was sent. Code: not_eligible.", digest: null });
  assert.deepEqual(quiet.paths(), []);
});

test("the server builds: the panel's blast asks for its quote-coin atoms and the wallet's leaf, and logs its dollars", async () => {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, calls } = transport({
    [COMMITS]: () => json(built(kind, { route: "allowlisted", amount: "12345678" })),
    [`${SPONSOR}/`]: () => json({ digest, effects: { status: "success", gas_used: "1" } }),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), sponsor_signature: "", expires_at_ms: 1, gas_budget: "1" }),
    [INTENT]: () => json({ status: "recorded", why: null }, 201),
  });
  const result = await runCommitFor({
    api: { getAccessToken: async () => null, fetch: fetcher },
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => "sig" },
    blockers: [],
    sale: MERIDIAN,
    input: { payWith: "USDC", pay: 12.345678, usd: 12.35, quote: 12.345678, why: "" },
    sourceEntryId: "a:12:0:0:0",
    allowlist: { index: 7n, wallet: SENDER, walletCap: 5_000_000_000n, proof: ["01".repeat(32)] },
  });
  assert.equal(result.status, "sent");
  // Atoms in the sale's quote coin (USDC: 6 decimals), and the leaf as the proof route answered it.
  assert.deepEqual(calls[0]!.body, {
    presale_id: PRESALE,
    pay_with: "QUOTE",
    amount: "12345678",
    allowlist: { index: "7", wallet_cap: "5000000000", proof: ["01".repeat(32)] },
  });
  const intent = calls.find((call) => call.path === INTENT)!.body as Record<string, unknown>;
  assert.deepEqual([intent.quote_amount, intent.usd_value, intent.source_entry_id], ["12345678", "12.35", "a:12:0:0:0"]);
});

test("T-028: the viewer's own position is the sale page's personal read, through the session helper", async () => {
  const VIEWER = "/api/social/presales/viewer";
  const mine = { commitment_usd: "500.00", commitment_atoms: "500000000", commits: [], claimed: false, refund_usd: null, refund_atoms: "0" };
  const { calls, fetcher } = transport({ [VIEWER]: () => json({ presales: { [PRESALE]: { following: [], following_total_usd: "0.00", following_total_atoms: "0", mine } }, rows: null }) });
  const read = await fetchViewerEntry({ getAccessToken: async () => null, fetch: fetcher }, PRESALE);
  assert.equal(read.status, "ok");
  assert.deepEqual(read.status === "ok" ? read.body?.mine : null, mine);
  assert.deepEqual(calls, [{ path: VIEWER, body: { presale_ids: [PRESALE] }, authorization: null, credentials: "same-origin" }]);
  // A sale the viewer never touched is no entry, and a refusal stays a refusal.
  const none = await fetchViewerEntry({ getAccessToken: async () => null, fetch: transport({ [VIEWER]: () => json({ presales: {}, rows: null }) }).fetcher }, PRESALE);
  assert.deepEqual(none, { status: "ok", httpStatus: 200, body: null });
  const refused = await fetchViewerEntry(
    { getAccessToken: async () => null, fetch: transport({ [VIEWER]: () => json({ error: { code: "account_required", message: "x" } }, 409) }).fetcher },
    PRESALE,
  );
  assert.equal(refused.status, "refused");
});

test("malformed commit kind and sponsor bytes fail before signing or executing", async () => {
  const { kind } = await offlineCommit();
  for (const stage of ["kind", "sponsor"]) {
    const signed: Uint8Array[] = [];
    const { fetcher, paths } = transport({
      [COMMITS]: () => json(built(kind, stage === "kind" ? { transaction_kind_bytes: "A" } : {})),
      [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: "%not base64%", expires_at_ms: 1 }),
    });
    const result = await runCommit(
      { api: { getAccessToken: async () => null, fetch: fetcher }, signer: { fee: "sponsored", address: SENDER, signTransaction: async (bytes) => { signed.push(bytes); return "sig"; } } },
      { presaleId: PRESALE, order: ORDER },
    );
    assert.deepEqual(result, { status: "failed", message: `${COMMIT_BYTES_CHANGED} Code: invalid_response.`, digest: null });
    assert.deepEqual(signed, []);
    assert.ok(!paths().some((path) => path.endsWith("/execute")), "nothing executed");
  }
});

test("a direct payment in a different quote coin is refused before any request or signature", async () => {
  const quiet = transport({});
  const result = await runCommitFor({
    api: { getAccessToken: async () => null, fetch: quiet.fetcher },
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => assert.fail("must not sign") },
    blockers: [], sale: MERIDIAN, input: { payWith: "WAL", pay: 50, usd: 50, quote: 50, why: "" }, sourceEntryId: null, allowlist: null,
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(quiet.paths(), []);
});

test("a sale whose end has passed sends nothing, even when the screen still showed it open", async () => {
  const quiet = transport({});
  const result = await runCommitFor({
    api: { getAccessToken: async () => null, fetch: quiet.fetcher },
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => assert.fail("must not sign") },
    blockers: [], sale: { ...MERIDIAN, allowlisted: false, endMs: Date.now() }, input: { payWith: "USDC", pay: 50, usd: 50, quote: 50, why: "" }, sourceEntryId: null, allowlist: null,
  });
  assert.deepEqual(result, { status: "failed", message: "This presale is not open for purchases. Nothing was sent. Code: commit_unavailable.", digest: null });
  assert.deepEqual(quiet.paths(), []);
});

/** The node does not answer: the look ends when the time it was given is over. */
const HANGS = Symbol("hangs");

/** One buy that Sui took and nobody answered. `look` is what the node then says about its digest, look by look; time runs by itself. */
async function lostBuy(look: (count: number, digest: string) => unknown, signal?: AbortSignal) {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, paths } = transport({
    [COMMITS]: () => json(built(kind)),
    [`${SPONSOR}/`]: () => json({ error: { code: "execution_unconfirmed" } }, 503),
    [SPONSOR]: () => json({ reservation_id: "lost-answer", transaction_bytes: toBase64(full), expires_at_ms: Date.now() + 60_000 }),
    [INTENT]: () => json({ status: "recorded", why: "accepted" }, 201),
  });
  const phases: CommitPhase[] = [];
  const waits: number[] = [];
  let looks = 0;
  let elapsed = 0;
  let given = Infinity;
  const onPhase = (phase: CommitPhase) => {
    phases.push(phase);
    if (phase !== "checking") return;
    const start = Date.now();
    mock.method(Date, "now", () => start + elapsed);
    mock.method(AbortSignal, "timeout", (ms: number) => { given = ms; return new AbortController().signal; });
    fastTimeouts((wait) => { waits.push(wait); elapsed += wait; });
  };
  const getTransaction = async (request: { digest: string }) => {
    const answer = look(++looks, request.digest);
    if (answer !== HANGS) return answer;
    elapsed += given;
    throw new DOMException("The look took too long.", "TimeoutError");
  };
  const client = { core: { getTransaction } } as unknown as ClientWithCoreApi;
  const signer: SponsoredSigner = { fee: "sponsored", address: SENDER, signTransaction: async () => "signature" };
  const result = await runCommit({ api: { getAccessToken: async () => null, fetch: fetcher, signal }, signer, onPhase, client: () => client }, { presaleId: PRESALE, order: ORDER });
  assert.equal(phases.at(-1), "checking", "the button says it is looking");
  assert.equal(paths().filter((path) => path.endsWith("/execute")).length, 1, "looking never sends");
  return { result, digest, waits, looks, elapsed };
}

/** A buy in a rush: at `step` the server answers `answers`, one after another, and then takes it. Time runs by itself. */
async function rushedBuy(t: TestContext, step: "build" | "sponsor" | "execute", ...answers: readonly (readonly [number, string])[]) {
  const { kind, full } = await offlineCommit();
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const left = [...answers];
  const at = (here: typeof step, body: unknown) => {
    const next = here === step ? left.shift() : undefined;
    return next ? json({ error: { code: next[1] } }, next[0]) : json(body);
  };
  const { fetcher, calls } = transport({
    [COMMITS]: () => at("build", built(kind)),
    [`${SPONSOR}/`]: () => at("execute", { digest, effects: { status: "success", gas_used: "1000" } }),
    [SPONSOR]: () => at("sponsor", { reservation_id: "rush", transaction_bytes: toBase64(full), expires_at_ms: Date.now() + 110_000 }),
    [INTENT]: () => json({ status: "recorded", why: "accepted" }, 201),
  });
  const phases: CommitPhase[] = [];
  let signatures = 0;
  const client = { core: { getTransaction: async () => { throw new Error("not found"); } } } as unknown as ClientWithCoreApi;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  const running = runCommit({
    api: { getAccessToken: async () => null, fetch: fetcher }, onPhase: (phase) => phases.push(phase), client: () => client,
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => `signature ${++signatures}` },
  }, { presaleId: PRESALE, order: ORDER });
  let over = false;
  void running.finally(() => { over = true; });
  const from = Date.now();
  while (!over) {
    t.mock.timers.tick(250);
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  return { result: await running, digest, phases, took: Date.now() - from, executes: calls.filter((call) => call.path.endsWith("/execute")).map((call) => call.body) };
}

const NO_ROOM = [503, "busy"] as const;
const UNCLEAR = [503, "service_unavailable"] as const;

for (const [step, phases] of [
  ["build", ["preparing", "waiting", "preparing", "waiting", "preparing", "signing", "executing"]],
  ["sponsor", ["preparing", "waiting", "preparing", "waiting", "preparing", "signing", "executing"]],
  ["execute", ["preparing", "signing", "executing", "waiting", "executing", "waiting", "executing"]],
] as const) test(`no room at ${step}: the page says that nothing was sent, tries again by itself, and the buy goes through`, async (t) => {
  const buy = await rushedBuy(t, step, NO_ROOM, NO_ROOM);
  assert.deepEqual(buy.result, { status: "sent", digest: buy.digest, amount: "50000000", why: "accepted", registered: true });
  assert.deepEqual(buy.phases, phases);
  assert.deepEqual(new Set(buy.executes.map((body) => JSON.stringify(body))).size, 1, "signed once, and sent with that signature");
});

for (const step of ["build", "sponsor", "execute"] as const) test(`no room at ${step} for half a minute: the buy ends, and nothing was sent`, async (t) => {
  const { result, took } = await rushedBuy(t, step, ...Array.from({ length: 20 }, () => NO_ROOM));
  assert.equal(result.status, "failed");
  assert.equal(result.status === "failed" && result.message, "Too many people are buying right now. Nothing was sent. Try again in a moment. Code: busy.");
  assert.ok(took >= 25_000 && took <= 35_000, `${took} ms`);
});

test("only an answer that proves it says that nothing was sent", async (t) => {
  for (const [what, answers, words] of [
    ["the gas it held ended while it stood in line", [NO_ROOM, [410, "reservation_expired"]], /^That didn’t go through\. Nothing was sent\./],
    ["the sign-in could not be checked", [[503, "identity_unavailable"]], /^Buying is paused for a moment\. Nothing was sent\./],
    ["the server can't say, and then has no room", [[503, "service_unavailable"], ...Array.from({ length: 20 }, () => NO_ROOM)], /^Your last buy may still go through\./],
    ["no room, then the server can't say, then the gas ended", [NO_ROOM, [503, "service_unavailable"], [410, "reservation_expired"]], /^Your last buy may still go through\./],
    ["it was sent and nobody knows the end", [NO_ROOM, [504, "execution_unconfirmed"]], /^Your last buy may still go through\./],
  ] as const) await t.test(what, async (inner) => {
    const { result } = await rushedBuy(inner, "execute", ...answers);
    assert.ok("message" in result);
    assert.match(result.message, words);
    for (const { digest } of couldRepeat(PLACE, "buy")) dropOpenTrade(PLACE, digest);
  });
});

test("once an answer was unclear, a later busy never says that nothing was sent", async (t) => {
  for (const [what, answers, phases, calls] of [
    ["unclear, then no room", [UNCLEAR, NO_ROOM, NO_ROOM], ["executing"], 4],
    ["no room, unclear, no room", [NO_ROOM, UNCLEAR, NO_ROOM], ["executing", "waiting", "executing"], 4],
    ["no room ever, after an unclear one", [UNCLEAR, ...Array.from({ length: 20 }, () => NO_ROOM)], ["executing", "checking"], 8],
    ["unclear each time", Array.from({ length: 20 }, () => UNCLEAR), ["executing", "checking"], 3],
    ["no room ever", Array.from({ length: 20 }, () => NO_ROOM), ["executing", ...Array.from({ length: 7 }, () => ["waiting", "executing"]).flat()], 8],
  ] as const) await t.test(what, async (inner) => {
    const buy = await rushedBuy(inner, "execute", ...answers);
    const steps = buy.phases.slice(buy.phases.indexOf("executing")).filter((phase, at, all) => phase !== all[at - 1]);
    assert.deepEqual(steps, phases);
    assert.equal(buy.executes.length, calls, "one budget of repeats, whatever the answers");
    for (const { digest } of couldRepeat(PLACE, "buy")) dropOpenTrade(PLACE, digest);
  });
});

test("a buy whose end nobody told is remembered, and the next one stops for it, also after a reload", async (t) => {
  const first = await rushedBuy(t, "execute", [504, "execution_unconfirmed"]);
  assert.equal(first.result.status, "pending");
  assert.deepEqual(couldRepeat(PLACE, "buy").map(({ digest, lastEpoch }) => [digest, lastEpoch]), [[first.digest, null]]);

  const press = (client: object, beside?: readonly string[]) => {
    const { fetcher, paths } = transport({ [COMMITS]: () => json({ error: { code: "busy" } }, 400) });
    const run = runCommit({
      api: { getAccessToken: async () => null, fetch: fetcher }, client: () => ({ core: client }) as ClientWithCoreApi,
      signer: { fee: "sponsored", address: SENDER, signTransaction: async () => assert.fail("nothing is signed") },
    }, { presaleId: PRESALE, order: ORDER, beside });
    return run.then((result) => ({ result, asked: paths() }));
  };
  const unknown = { getTransaction: async () => { throw new Error("not found"); }, getObject: async () => { throw new Error("no answer"); } };
  assert.deepEqual(await press(unknown), { result: { status: "repeat", open: [first.digest] }, asked: [] }, "nothing is even built");
  assert.deepEqual((await press(unknown, [first.digest])).asked, [COMMITS], "the trader agreed to buy next to it");

  const landed = await press({ getTransaction: async () => onSui(first.digest, true) });
  assert.deepEqual(landed, { result: { status: "failed", message: COMMIT_LAST_LANDED, digest: null }, asked: [] });
  assert.deepEqual(couldRepeat(PLACE, "buy"), []);
  assert.deepEqual((await press(unknown)).asked, [COMMITS], "the next press buys");
});

test("a buy that another tab sends while this one is signed stops this one", async () => {
  const { kind, full } = await offlineCommit();
  const { fetcher, paths } = transport({
    [COMMITS]: () => json(built(kind)),
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), expires_at_ms: 1 }),
    [INTENT]: () => json({ status: "recorded", why: "accepted" }, 201),
  });
  const result = await runCommit({
    api: { getAccessToken: async () => null, fetch: fetcher },
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => { keepOpenTrade(PLACE, { digest: "other", side: "buy", sponsored: true }); return "sig"; } },
  }, { presaleId: PRESALE, order: ORDER });
  assert.deepEqual(result, { status: "repeat", open: ["other"] });
  assert.ok(!paths().some((path) => path.endsWith("/execute")));
});

/** Another tab of the browser, or this one before a reload: the same code with a memory of its own. */
async function otherTab() {
  const url = new URL("../../launchpad/trade/open-trade.ts?another-tab", import.meta.url).href;
  const tab = await import(url) as typeof import("#web/components/launchpad/trade/open-trade.ts");
  assert.notEqual(tab.keepOpenTrade, keepOpenTrade);
  return {
    sends: (digest: string) => tab.keepOpenTrade(PLACE, { digest, side: "buy", sponsored: true }),
    hearsTheEnd: (digest: string) => tab.dropOpenTrade(PLACE, digest, "confirmed"),
    open: () => tab.couldRepeat(PLACE, "buy").map(({ digest }) => digest),
  };
}

/** One whole press in a tab, its digest its own. `during` runs while it asks Sui, while the wallet signs and while its buy is on its way. */
async function press(during: Partial<Record<"asking" | "signing" | "sending", () => unknown>> = {}, beside?: readonly string[], end: "success" | "failure" | "refused" = "success") {
  const { kind, full } = await offlineCommit(10_000_000 + (presses += 1));
  const digest = TransactionDataBuilder.getDigestFromBytes(full);
  const { fetcher, paths } = transport({
    [COMMITS]: () => json(built(kind)),
    [`${SPONSOR}/`]: async () => {
      await during.sending?.();
      return end === "refused" ? json({ error: { code: "reservation_expired" } }, 410) : json({ digest, effects: { status: end, gas_used: "1000" } });
    },
    [SPONSOR]: () => json({ reservation_id: "r1", transaction_bytes: toBase64(full), expires_at_ms: 1 }),
    [INTENT]: () => json({ status: "recorded", why: "accepted" }, 201),
  });
  const client = { core: {
    getTransaction: async () => { await during.asking?.(); throw new Error("not found"); },
    getObject: async () => { throw new Error("no answer"); },
  } } as unknown as ClientWithCoreApi;
  const result = await runCommit({
    api: { getAccessToken: async () => null, fetch: fetcher }, client: () => client,
    signer: { fee: "sponsored", address: SENDER, signTransaction: async () => { await during.signing?.(); return "sig"; } },
  }, { presaleId: PRESALE, order: ORDER, beside });
  return { digest, result, sent: paths().some((path) => path.endsWith("/execute")) };
}
let presses = 0;

test("a buy of another tab stops this one, also when it ends and is forgotten before anyone tells this tab", async () => {
  const tab = await otherTab();
  tab.sends("theirs");
  const whileAsking = await press({ asking: () => tab.hearsTheEnd("theirs") });
  assert.deepEqual([whileAsking.result, whileAsking.sent], [{ status: "repeat", open: ["theirs"] }, false], "it went through while this tab asked about it");
  assert.deepEqual(tab.open(), []);

  const theirs: string[] = [];
  const buys = async () => { const { digest, sent } = await press(); assert.ok(sent); theirs.push(digest); };
  const whileSigning = await press({ signing: buys });
  assert.deepEqual([whileSigning.result, whileSigning.sent], [{ status: "repeat", open: theirs }, false], "it began and ended while this tab signed");
  assert.deepEqual(tab.open(), []);

  const agreed = await press({}, theirs);
  assert.deepEqual([agreed.result.status, agreed.sent], ["sent", true], "the trader was asked, and buys again");
  assert.deepEqual(tab.open(), []);
});

test("of three tabs that finish signing together, one sends and the others ask about its buy", async () => {
  let signed = 0;
  const all = Promise.withResolvers<void>();
  const over = Promise.withResolvers<void>();
  const together = { signing: () => { if ((signed += 1) === 3) all.resolve(); return all.promise; }, sending: () => over.promise };
  const running = [press(together), press(together), press(together)];
  let asked = 0;
  for (const each of running) void each.then(({ sent }) => { if (!sent && (asked += 1) === 2) over.resolve(); });
  const ends = await Promise.all(running);
  const [first, ...more] = ends.filter(({ sent }) => sent);
  assert.deepEqual([first?.result.status, more], ["sent", []]);
  for (const { result } of ends.filter(({ sent }) => !sent)) assert.deepEqual(result, { status: "repeat", open: [first!.digest] });
});

test("another tab's buy is asked about wherever it falls between this tab's reads, and it can be over at any later moment", async (t) => {
  const tab = await otherTab();
  const LAST = `blast:last-buy:v1:${SENDER}:${PRESALE}`;
  t.after(() => { afterRead = null; });
  let crossed = 0;
  for (let read = 1; ; read += 1) {
    let reads = 0;
    const theirs = `their buy after read ${read}`;
    const isOn = () => reads >= read;
    afterRead = () => {
      if ((reads += 1) !== read) return;
      // As the page does it: first the record, then the sale's last buy.
      tab.sends(theirs);
      stored[LAST] = theirs;
    };
    const ends = () => { if (isOn()) tab.hearsTheEnd(theirs); };
    let sending = false;
    const { result, sent } = await press({ asking: ends, signing: ends, sending: () => { sending = true; } });
    afterRead = null;
    for (const { digest } of couldRepeat(PLACE, "buy")) dropOpenTrade(PLACE, digest);
    // It came only after this tab's own check, which a lock keeps apart in a browser.
    if (sending) break;
    crossed = read;
    assert.deepEqual([result, sent], [{ status: "repeat", open: [theirs] }, false]);
  }
  assert.ok(crossed >= 6, `${crossed} moments`);
});

for (const end of ["refused", "failure"] as const) test(`a buy that ends as ${end} moved no coins, so no other tab asks about it`, async () => {
  const LAST = `blast:last-buy:v1:${SENDER}:${PRESALE}`;
  const beside = await press({ signing: async () => assert.equal((await press({}, undefined, end)).sent, true) });
  assert.deepEqual([beside.result.status, stored[LAST]], ["sent", beside.digest]);

  await press({}, undefined, end);
  assert.equal(stored[LAST], beside.digest, "the last buy that went through is the last one again");
  const { promise: refused, resolve } = Promise.withResolvers<void>();
  const slow = press({ sending: () => refused }, undefined, end);
  while (stored[LAST] === beside.digest) await new Promise((each) => setImmediate(each));
  const knowingly = await press({}, [stored[LAST]!]);
  resolve();
  await slow;
  assert.equal(stored[LAST], knowingly.digest, "a later buy stays the last one");
});

test("a buy that went through is asked about, also when later ones that overlapped were turned away", async () => {
  const LAST = `blast:last-buy:v1:${SENDER}:${PRESALE}`;
  let landed = "";
  const { result, sent } = await press({ signing: async () => {
    landed = (await press()).digest;
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const nextAfter = async (digest: string) => {
      while (stored[LAST] === digest) await new Promise((each) => setImmediate(each));
      return stored[LAST]!;
    };
    const slow = press({ sending: () => first.promise }, undefined, "refused");
    const theirs = await nextAfter(landed);
    const slower = press({ sending: () => second.promise }, [theirs], "refused");
    await nextAfter(theirs);
    first.resolve();
    await slow;
    second.resolve();
    await slower;
  } });
  assert.notEqual(stored[LAST], undefined);
  assert.deepEqual([result.status, sent], ["repeat", false]);
});

for (const failing of ["at both ends", "only when it is sent", "only when it is turned away"] as const) {
  test(`a buy that is turned away erases no newer one when the lock fails ${failing}`, async (t) => {
    const LAST = `blast:last-buy:v1:${SENDER}:${PRESALE}`;
    const earlier = (await press()).digest;
    const lock = navigator.locks.request.bind(navigator.locks) as (key: string, step: () => unknown) => Promise<unknown>;
    let ended = false;
    t.mock.method(navigator.locks, "request", async (key: string, step: () => unknown) => {
      if (failing === "at both ends" || ended === (failing === "only when it is turned away")) throw new Error("no locks here");
      return lock(key, step);
    });
    t.after(() => { afterRead = null; });
    const { digest } = await press({ sending: () => {
      ended = true;
      // Another tab sends one right after this tab looks which one is the last.
      afterRead = (key) => { if (key === LAST) stored[LAST] = "newer"; };
    } }, undefined, "refused");
    afterRead = null;
    assert.notEqual(stored[LAST], earlier);
    assert.ok([digest, "newer"].includes(stored[LAST]!));
    assert.deepEqual(couldRepeat(PLACE, "buy"), []);
  });
}

test("without locks a press still checks, and is remembered", async (t) => {
  t.mock.method(navigator.locks, "request", async () => { throw new Error("no locks here"); });
  const tab = await otherTab();
  const onItsWay: string[][] = [];
  const bought = await press({ sending: () => onItsWay.push(tab.open()) });
  assert.deepEqual([bought.result.status, onItsWay], ["sent", [[bought.digest]]]);
  assert.equal((await press({ signing: () => tab.sends("theirs") })).result.status, "repeat");
});

test("a buy that was open before a reload is asked about after it", async () => {
  const before = await otherTab();
  before.sends("before the reload");
  const { result, sent } = await press();
  assert.deepEqual([result, sent], [{ status: "repeat", open: ["before the reload"] }, false]);
});

const onSui = (digest: string, success: boolean) => {
  const kind = success ? "Transaction" : "FailedTransaction";
  return { $kind: kind, [kind]: { digest, checkpoint: "100", effects: { status: { success }, transactionDigest: digest } } };
};

test("a lost answer to a buy that landed is the normal success, once a checkpoint holds it", async () => {
  const { result, digest, waits } = await lostBuy((look, asked) => {
    if (look === 1) throw new Error("not found");
    return look === 2 ? { $kind: "Transaction", Transaction: { digest: asked, checkpoint: null, effects: { status: { success: true }, transactionDigest: asked } } } : onSui(asked, true);
  });
  assert.deepEqual(result, { status: "sent", digest, amount: "50000000", why: "accepted", registered: true });
  assert.deepEqual(waits, [2_000, 4_000, 8_000]);
});

test("a lost answer to a buy that failed on Sui says so, and the same amount may be sent again", async () => {
  const { result, digest } = await lostBuy((_look, asked) => onSui(asked, false));
  assert.deepEqual(result, { status: "failed", message: "The buy failed on Sui. Your coins did not move. Code: execution_failed.", digest });
});

test("a buy nobody can find for half a minute stays unknown, never a failure", async () => {
  const { result, digest, waits } = await lostBuy(() => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(result, { status: "pending", message: "Your last buy may still go through. Blast on another device won’t warn you about it. Check your activity before you buy again. Code: execution_unconfirmed.", digest });
  assert.deepEqual(waits, [2_000, 4_000, 8_000, 16_000]);
});

test("a node that never answers frees the button within 40 seconds", async () => {
  const { result, elapsed } = await lostBuy(() => HANGS);
  assert.equal(result.status, "pending");
  assert.equal(elapsed, 40_000, "30 seconds, and the last look's own 10");
});

test("an account changed during the look ends it, and never as a failure", async () => {
  const account = new AbortController();
  const { result, looks } = await lostBuy(() => { account.abort(); throw new Error("not found"); }, account.signal);
  assert.equal(result.status, "pending");
  assert.equal(looks, 1, "nobody looks for another account's buy");
});
