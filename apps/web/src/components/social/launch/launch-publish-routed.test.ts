import assert from "node:assert/strict";
import test from "node:test";

import { ObjectError, TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase64 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { countdownOn } from "../../../../test/fixtures/social/escape-key.ts";
import { fromPress } from "../transaction-delay.ts";
import type { LaunchPayPlan } from "./launch-pay-plan.ts";
import { launchProgressKey, launchReceipt, publishLaunch, type LaunchPaymentRouting } from "./launch-publish-flow.ts";

/*
 * A routed `create_launch` whose bytes were replaced (expired quotes, or a plan the server rebuilt)
 * can still land: a signed wallet-paid transaction never expires. These runs take the worker's
 * publication (it hands the coin back without a chain read), find the coin registered, then reach
 * `create_launch` with a quoted payment.
 */

const ID = "00000000-0000-4000-8000-000000000101";
const CREATOR = `0x${"a".repeat(64)}`;
const PKG = CREATOR;
const COIN = `${PKG}::night::NIGHT`;
const LAUNCH_ID = `0x${"b1".repeat(32)}`;
const REF = { object_id: CREATOR, version: "1", digest: "receipt" };
const DELIVERED = { launchpad_original_package_id: PKG, coin: { coin_type: COIN, ticket: REF, currency: REF, sealed_treasury_cap: REF } };
const ROUTED: LaunchPayPlan = {
  fee: "routed", firstBuy: "none", spentSui: 0n,
  routes: [{
    leg: "fee", field: "fee_quote_id", pay: { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 }, amountIn: 4_100_000n,
    lands: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 }, need: 2_000_000_000n, minOut: 2_000_000_000n,
    quoteId: "q1.fee_quote_aaaaaaaaaaa", expiresAtMs: Date.now() + 20_000,
  }],
};

/** A fully resolved creator-paid transaction; `version` makes each one's digest its own. */
async function launchBytes(version: string) {
  const transaction = new Transaction();
  transaction.setSender(CREATOR);
  transaction.setGasBudget(1_000_000n);
  transaction.setGasPrice(1_000n);
  transaction.setGasPayment([{ objectId: `0x${"ab".padStart(64, "0")}`, version, digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: `${PKG}::example::create` });
  const bytes = await transaction.build();
  return { json: await transaction.toJSON(), bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
}

/** The chain's answer for a launch that landed under `digest`. */
const landedLaunch = (digest: string) => ({
  $kind: "Transaction",
  Transaction: {
    digest,
    effects: { status: { success: true }, changedObjects: [{ idOperation: "Created", objectId: LAUNCH_ID, outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } } }] },
    objectTypes: { [LAUNCH_ID]: `${PKG}::launch::Launch<${COIN},0x2::sui::SUI>` },
  },
});

type Chain = Readonly<{ landed: (digest: string, lookup: number) => boolean }>;

function chain({ landed }: Chain) {
  const lookups = new Map<string, number>();
  let sent: string | null = null;
  const client = { core: {
    async getObjects({ objectIds }: { objectIds: string[] }) {
      return { objects: objectIds.map((objectId) => ({ objectId, type: `0x2::coin_registry::Currency<${normalizeStructTag(COIN)}>`, owner: { $kind: "Shared", Shared: { initialSharedVersion: "7" } } })) };
    },
    async getTransaction({ digest }: { digest: string }) {
      const lookup = (lookups.get(digest) ?? 0) + 1;
      lookups.set(digest, lookup);
      if (digest === sent || landed(digest, lookup)) return landedLaunch(digest);
      throw new TransactionError("notFound", digest);
    },
    getBalance: async () => ({ balance: { balance: "100000000000" } }),
    async executeTransaction({ transaction }: { transaction: Uint8Array }) {
      sent = TransactionDataBuilder.getDigestFromBytes(transaction);
      return { $kind: "Transaction", Transaction: { digest: sent } };
    },
    waitForTransaction: async ({ digest }: { digest: string }) => landedLaunch(digest),
  } } as unknown as ClientWithCoreApi;
  return { client, lookups };
}

type Saved = Readonly<{ bytes: string; digest: string; routeExpiresAtMs?: number; signed?: boolean }>;

function storage(saved: Saved | null, superseded?: readonly string[]) {
  const key = launchProgressKey(ID, CREATOR);
  const values = new Map<string, string>();
  const step = saved && {
    bytes: saved.bytes, digest: saved.digest, package: PKG,
    ...(saved.routeExpiresAtMs ? { routeExpiresAtMs: saved.routeExpiresAtMs } : {}), ...(saved.signed === undefined ? {} : { signed: saved.signed }),
  };
  const replaced = superseded ? { superseded: superseded.map((digest) => ({ digest, package: PKG })) } : {};
  if (step || superseded) values.set(key, JSON.stringify({ version: 1, transactions: step ? { create_launch: step } : {}, ...replaced }));
  return {
    key, values,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}

/**
 * The launch server: the worker's coin, then each `create_launch` answered by `answer` (a plan for
 * `replacement`, or a refusal), and the record of the finished launch.
 */
function server(replacement: Awaited<ReturnType<typeof launchBytes>>, answer: "plan" | Readonly<Record<string, unknown>> = "plan") {
  const bodies: Record<string, unknown>[] = [];
  const recorded: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (String(url).includes("/published")) {
      recorded.push(String(body.launch_id));
      return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    }
    bodies.push(body);
    if (body.step === "post_quantum") return Response.json(DELIVERED);
    if (answer !== "plan") return Response.json({ error: answer }, { status: 400 });
    return Response.json({ draft_id: ID, version: 1, launchpad_original_package_id: PKG, core_original_package_id: PKG,
      deployment_fingerprint: "a".repeat(64), steps: [{ kind: "create_launch", transaction: replacement.json }] });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, bodies, recorded };
}

function run(client: ClientWithCoreApi, store: ReturnType<typeof storage>, fetch: typeof globalThis.fetch, extra: Partial<Parameters<typeof publishLaunch>[0]> = {}) {
  const routing: LaunchPaymentRouting = { plan: async (step) => { assert.equal(step, "create_launch"); return ROUTED; } };
  let signs = 0;
  const done = publishLaunch({
    api: { getAccessToken: async () => "token", fetch }, client, storage: store, draftId: ID, version: 1, creator: CREATOR, fee: "wallet",
    paymentState: "paid", postQuantum: { worker: CREATOR, fee_mist: "3000000000" }, payment: routing, progress: () => {},
    sign: async (bytes) => { signs++; return { bytes: toBase64(bytes), signature: "sig" }; },
    ...extra,
  });
  return { done, signs: () => signs };
}

/** The launch reached its record (here refused with a 503): the paid launch is never sent twice. */
const RECORDING = /Your coin is trading\. Its banner and links couldn’t save yet/;
const superseded = (store: ReturnType<typeof storage>) => JSON.parse(store.values.get(store.key) ?? "{}").superseded as { digest: string }[] | undefined;

test("an expired routed launch that lands while its replacement is priced is recorded, never signed again", async () => {
  const old = await launchBytes("1");
  const replacement = await launchBytes("2");
  // Not there when the press looks, there by the time the replacement would be signed.
  const { client } = chain({ landed: (digest, lookup) => digest === old.digest && lookup >= 2 });
  const store = storage({ ...old, routeExpiresAtMs: 1_000 });
  const api = server(replacement);
  const { done, signs } = run(client, store, api.fetch);
  await assert.rejects(done, RECORDING);
  assert.deepEqual(api.recorded, [LAUNCH_ID]);
  assert.equal(signs(), 0);
  const create = api.bodies.find((body) => body.step === "create_launch")!;
  assert.equal(create.fee_quote_id, ROUTED.routes[0]!.quoteId, "create_launch carries the quote");
  assert.deepEqual(superseded(store)?.map((entry) => entry.digest), [old.digest]);
});

test("bytes the server rebuilt replace the saved ones only after the saved ones are read twice", async () => {
  const old = await launchBytes("1");
  const replacement = await launchBytes("2");
  // Unexpired and unseen at the first two reads; it lands a second later.
  const { client, lookups } = chain({ landed: (digest, lookup) => digest === old.digest && lookup >= 3 });
  const store = storage(old);
  const api = server(replacement);
  const { done, signs } = run(client, store, api.fetch);
  await assert.rejects(done, RECORDING);
  assert.deepEqual(api.recorded, [LAUNCH_ID]);
  assert.equal(signs(), 0);
  assert.equal(lookups.get(old.digest), 3);
});

test("with no earlier launch on chain the replacement is signed once, and the replaced digest is kept", async () => {
  const old = await launchBytes("1");
  const replacement = await launchBytes("2");
  const { client } = chain({ landed: () => false });
  const store = storage({ ...old, routeExpiresAtMs: 1_000 });
  const api = server(replacement);
  const { done, signs } = run(client, store, api.fetch);
  await assert.rejects(done, RECORDING);
  assert.equal(signs(), 1);
  assert.deepEqual(api.recorded, [LAUNCH_ID]);
  const saved = JSON.parse(store.values.get(store.key)!);
  assert.equal(saved.transactions.create_launch.digest, replacement.digest);
  assert.ok(saved.transactions.create_launch.routeExpiresAtMs > Date.now(), "the new bytes carry their quotes' expiry");
  assert.deepEqual(saved.superseded.map((entry: { digest: string }) => entry.digest), [old.digest]);
  assert.equal(saved.transactions.create_launch.signed, true, "the wallet signed the replacement");
});

test("bytes the wallet never signed are not kept as candidates, and never push a signed one out", async () => {
  const unsigned = await launchBytes("1");
  const replacement = await launchBytes("2");
  // Eight signed candidates already fill the list.
  const signed = await Promise.all(["11", "12", "13", "14", "15", "16", "17", "18"].map(launchBytes));
  const { client, lookups } = chain({ landed: () => false });
  const store = storage({ ...unsigned, routeExpiresAtMs: 1_000, signed: false }, signed.map((entry) => entry.digest));
  const api = server(replacement);
  const { done, signs } = run(client, store, api.fetch);
  await assert.rejects(done, RECORDING);
  assert.equal(signs(), 1);
  assert.deepEqual(superseded(store)?.map((entry) => entry.digest), signed.map((entry) => entry.digest));
  assert.equal(lookups.get(unsigned.digest), 1, "read once as the saved step, never probed as a candidate");
  // Each probe pass reads every candidate: twice before signing (no wallet no, no failure after).
  assert.equal(lookups.get(signed[0]!.digest), 2);
});

test("a no in the wallet right after the pre-sign probe is not probed again", async () => {
  const old = await launchBytes("1");
  const replacement = await launchBytes("2");
  const { client, lookups } = chain({ landed: () => false });
  const store = storage({ ...old, routeExpiresAtMs: 1_000 });
  const api = server(replacement);
  const { done, signs } = run(client, store, api.fetch, { sign: async () => { throw Object.assign(new Error("User rejected the request."), { code: 4001 }); } });
  await assert.rejects(done, /Launching was cancelled in your wallet/);
  assert.equal(signs(), 0);
  // One read as the saved step, two as a candidate before signing; none after the no.
  assert.equal(lookups.get(old.digest), 3);
  const saved = JSON.parse(store.values.get(store.key)!);
  assert.equal(saved.transactions.create_launch.signed, false, "the replacement waits for the wallet, unsigned");
});

test("progress probes the local candidates even when the server already holds a create_launch", async () => {
  const old = await launchBytes("1");
  const current = await launchBytes("2");
  const progress = { creator: CREATOR, create_launch: { bytes: current.bytes, digest: current.digest, package: PKG } };
  const input = { creator: CREATOR, draftId: ID, version: 1 };
  const landed = chain({ landed: (digest) => digest === old.digest }).client;
  assert.deepEqual(await launchReceipt({ ...input, client: landed, storage: storage(null, [old.digest]) }, progress as never), { launchId: LAUNCH_ID });
  // A local checkpoint that can't be read adds nothing where the server's progress decides.
  const broken = storage(null);
  broken.values.set(broken.key, "{not json");
  assert.deepEqual(await launchReceipt({ ...input, client: chain({ landed: () => false }).client, storage: broken }, progress as never),
    { launchId: null, coinPublished: false, unconfirmed: true });
});

test("a refusal that the ticket is gone finds the replaced launch that took it and records it", async () => {
  const old = await launchBytes("1");
  const replacement = await launchBytes("2");
  const { client } = chain({ landed: (digest, lookup) => digest === old.digest && lookup >= 3 });
  const store = storage({ ...old, routeExpiresAtMs: 1_000 });
  const api = server(replacement, { code: "invalid_request", field: "coin", reason: "not_owned" });
  const { done, signs } = run(client, store, api.fetch);
  await assert.rejects(done, RECORDING);
  assert.deepEqual(api.recorded, [LAUNCH_ID]);
  assert.equal(signs(), 0);
});

test("progress reads a replaced launch that landed as the launch, and unseen expired bytes as unconfirmed", async () => {
  const old = await launchBytes("1");
  const current = await launchBytes("2");
  const checkpoint = (landed: boolean) => {
    const store = storage({ ...current, routeExpiresAtMs: 1_000 });
    store.values.set(store.key, JSON.stringify({ ...JSON.parse(store.values.get(store.key)!), superseded: [{ digest: old.digest, package: PKG }] }));
    return { client: chain({ landed: (digest) => landed && digest === old.digest }).client, storage: store };
  };
  const input = { creator: CREATOR, draftId: ID, version: 1 };
  assert.deepEqual(await launchReceipt({ ...input, ...checkpoint(true) }), { launchId: LAUNCH_ID });
  assert.deepEqual(await launchReceipt({ ...input, ...checkpoint(false) }), { launchId: null, coinPublished: false, unconfirmed: true });
});

/** A launch server answering each `create_launch` request in turn, then 503 on the record. */
function scripted(answers: ReadonlyArray<Awaited<ReturnType<typeof launchBytes>> | Readonly<Record<string, unknown>>>) {
  const bodies: Record<string, unknown>[] = [];
  const recorded: string[] = [];
  let next = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (String(url).includes("/published")) {
      recorded.push(String(body.launch_id));
      return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    }
    if (body.step === "post_quantum") return Response.json(DELIVERED);
    bodies.push(body);
    const answer = answers[Math.min(next++, answers.length - 1)]!;
    if (!("json" in answer)) return Response.json({ error: answer }, { status: 400 });
    return Response.json({ draft_id: ID, version: 1, launchpad_original_package_id: PKG, core_original_package_id: PKG,
      deployment_fingerprint: "a".repeat(64), steps: [{ kind: String(body.step), transaction: answer.json }] });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, bodies, recorded };
}

test("the receipt names the swap only for new routed bytes; bytes the server hands back keep their own", async () => {
  const fresh = await launchBytes("2");
  const details: (string | undefined)[] = [];
  const onConfirmed = (_step: string, _digest: string, detail?: string) => { details.push(detail); };
  {
    const store = storage(null);
    const api = scripted([fresh]);
    const { done } = run(chain({ landed: () => false }).client, store, api.fetch, { onConfirmed });
    await assert.rejects(done, RECORDING);
  }
  // The same bytes as the saved, unexpired step: built from earlier quotes, so no figures and no new expiry.
  const saved = await launchBytes("3");
  const store = storage(saved);
  const api = scripted([saved]);
  const { done, signs } = run(chain({ landed: () => false }).client, store, api.fetch, { onConfirmed });
  await assert.rejects(done, RECORDING);
  assert.equal(signs(), 1);
  assert.deepEqual(details, ["Fee: 4.1\u00a0USDC → 2\u00a0SUI", undefined]);
});

test("plan_already_built is answered by the bytes already built only when they landed; else nothing is signed", async () => {
  const built = await launchBytes("4");
  const refusal = { code: "invalid_request", field: "fee_quote_id", reason: "plan_already_built" };
  {
    const api = scripted([refusal, built]);
    const { done, signs } = run(chain({ landed: (digest) => digest === built.digest }).client, storage(null), api.fetch);
    await assert.rejects(done, RECORDING);
    assert.equal(signs(), 0);
    assert.deepEqual(api.recorded, [LAUNCH_ID]);
    assert.equal(api.bodies[0]!.fee_quote_id, ROUTED.routes[0]!.quoteId);
    assert.equal(api.bodies[1]!.fee_quote_id, undefined, "asked again without quotes");
  }
  const api = scripted([refusal, built]);
  const { done, signs } = run(chain({ landed: () => false }).client, storage(null), api.fetch);
  await assert.rejects(done, /already prepared to pay the fee \(2\u00a0SUI\) another way.*Code: invalid_request\/plan_already_built\./);
  assert.equal(signs(), 0);
});

test("publish_coin sends the quotes to weigh the wallet, and its receipt names no swap", async () => {
  const transaction = await launchBytes("5");
  const bodies: Record<string, unknown>[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    return Response.json({ draft_id: ID, version: 1, launchpad_original_package_id: PKG, core_original_package_id: PKG,
      deployment_fingerprint: "a".repeat(64), steps: [{ kind: "publish_coin", transaction: transaction.json }] });
  }) as unknown as typeof globalThis.fetch;
  const stop = new Error("stop after the receipt");
  let detail: string | undefined = "unset";
  const routing: LaunchPaymentRouting = { plan: async (step) => { assert.equal(step, "publish_coin"); return ROUTED; } };
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch }, client: chain({ landed: (digest) => digest === transaction.digest }).client,
    storage: storage(null), draftId: ID, version: 1, creator: CREATOR, fee: "wallet", payment: routing, progress: () => {},
    sign: () => assert.fail("already on chain"),
    onConfirmed: (step, _digest, text) => { assert.equal(step, "publish_coin"); detail = text; throw stop; },
  }), (error) => error === stop);
  assert.equal(detail, undefined);
  assert.equal(bodies[0]!.step, "publish_coin");
  assert.equal(bodies[0]!.fee_quote_id, ROUTED.routes[0]!.quoteId);
});

/** The chain with the coin's registration missing until `registered` says so. */
function unregistered(registered: () => boolean) {
  const { core } = chain({ landed: () => false }).client;
  return { core: { ...core, getObjects: async (ask: Parameters<typeof core.getObjects>[0]) => registered()
    ? core.getObjects(ask)
    : { objects: ask.objectIds.map((id) => new ObjectError("notFound", id, { reason: "notFound" })) } } } as ClientWithCoreApi;
}

test("Escape on the registration's countdown plans no launch, also when Blast's worker registered the coin meanwhile", async (t) => {
  const register = await launchBytes("6");
  const api = scripted([register, await launchBytes("7")]);
  let registered = false;
  const { counted, escape } = countdownOn(t, () => {
    registered = true;
    escape();
  });
  const store = storage(null);
  // A registration this wallet already saved is resumed at once, without the wait for the worker.
  const saved = { bytes: register.bytes, digest: register.digest, package: PKG };
  store.values.set(store.key, JSON.stringify({ version: 1, transactions: { register_currency: saved } }));
  const client = unregistered(() => registered);
  const sign = () => assert.fail("a cancelled step is never signed");
  let shown: string | undefined;
  const progress = (step: string) => { shown = step; };
  await assert.rejects(fromPress((press) => run(client, store, api.fetch, { press, sign, progress }).done), /Launching was cancelled/);
  assert.deepEqual([counted, api.bodies.map((body) => body.step), shown], [["Publish"], ["register_currency"], "register_currency"]);
});

test("Escape while the launch waits for the coin's registration plans no further step", async (t) => {
  const api = scripted([await launchBytes("7")]);
  const { counted, escape } = countdownOn(t);
  const client = unregistered(() => {
    escape();
    return true;
  });
  await assert.rejects(fromPress((press) => run(client, storage(null), api.fetch, { press }).done), /Launching was cancelled/);
  assert.deepEqual([counted, api.bodies], [[], []]);
});
