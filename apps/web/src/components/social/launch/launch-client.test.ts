import assert from "node:assert/strict";
import test from "node:test";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { MIST_PER_SUI, toBase64 } from "@mysten/sui/utils";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { blankLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { createQuotes } from "@blast/core/modules/social/contracts/create.ts";
import { launchDraftAbandonRequestSchema, launchDraftResponseSchema } from "@blast/core/modules/social/contracts/launch.ts";
import { abandonLaunchDraft, fetchLaunchDrafts, fetchLaunchDraft, requestLaunchStep, saveLaunchDraft } from "./launch-client.ts";
import { LaunchPriceChanged } from "./launch-pay-refusal.ts";
import { publishLaunch } from "./launch-publish-flow.ts";

const id = "00000000-0000-4000-8000-000000000101";
const address = `0x${"a".repeat(64)}`;
const rules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: "0",
  protocol_fee_share_bps: 6500, pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
  quotes: ["0x2::sui::SUI"], cetus_tiers: null, bluefin_options: { status: "unavailable" },
};
const draft = {
  draft_id: id, version: 1, created_at_ms: 1, updated_at_ms: 2,
  draft: blankLaunchDraft(""), logo_url: null, cover: null, publishing: false,
  published_launch_id: null, issues: [{ section: "coin", path: "name", message: "Add a name" }], rules,
};
const api = (body: unknown) => ({ getAccessToken: async () => "token", fetch: async () => Response.json(body) });

test("launch reads accept unfinished stored drafts and reject malformed nested rules", async () => {
  const result = await fetchLaunchDraft(api(draft), id);
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.deepEqual(result.body, draft);
  const bad = await fetchLaunchDraft(api({ ...draft, rules: { ...rules, creation_fee: 1 } }), id);
  assert.equal(bad.status, "error");
  const latest = await fetchLaunchDrafts(api({ drafts: [{ draft_id: id, version: 1, updated_at_ms: 2, name: "", symbol: "", logo_url: null }] }));
  assert.equal(latest.status, "ok");
  if (latest.status === "ok") assert.equal(latest.body.drafts[0]?.draft_id, id);
  assert.ok(!launchDraftResponseSchema.safeParse({ ...draft, draft: { ...draft.draft, first_buy: 0.00001 } }).success);
});

test("a raise in a two-decimal coin above a billion survives both save and reopen responses", async () => {
  const cent = createQuotes().find((quote) => quote.symbol === "CENT")!;
  const value = { ...draft.draft, quote_type: cent.quote_type, graduation_target: 1_100_000_000_000.01, virtual_quote: 388_200_000_000 };
  const response = { ...draft, draft: value, rules: { ...rules, quotes: [cent.quote_type] } };
  const saved = await saveLaunchDraft(api(response), id, 0, value, {});
  const reopened = await fetchLaunchDraft(api(response), id);
  for (const result of [saved, reopened]) {
    assert.equal(result.status, "ok");
    if (result.status === "ok") assert.deepEqual(result.body.draft, value);
  }
});

test("draft requests opt into both creator-fee recipients and catalog quote coins", async () => {
  const urls: string[] = [];
  const seen = (body: unknown) => ({ getAccessToken: async () => "token", fetch: async (url: RequestInfo | URL) => { urls.push(String(url)); return Response.json(body); } });
  await fetchLaunchDrafts(seen({ drafts: [] }));
  await fetchLaunchDraft(seen(draft), id);
  await saveLaunchDraft(seen(draft), id, 1, draft.draft, {});
  await abandonLaunchDraft(seen({}), id);
  await requestLaunchStep(seen({}), id, 1, address, "publish_coin", null, "wallet");
  assert.equal(urls.length, 5);
  for (const url of urls) {
    const params = new URL(url, "https://blast.test").searchParams;
    assert.equal(params.get("creator_fee_recipient"), "1", url);
    assert.equal(params.get("catalog_quotes"), "1", url);
  }
});

test("an abandon names the draft version this page saw, and a draft never saved names none", async () => {
  const bodies: unknown[] = [];
  const seen = { getAccessToken: async () => "token", fetch: async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return Response.json({ abandoned: true }); } };
  const stamp = "1765000000.123456";
  await abandonLaunchDraft(seen, id, stamp, 7);
  await abandonLaunchDraft(seen, id, stamp, 0);
  await abandonLaunchDraft(seen, id);
  assert.deepEqual(bodies, [{ abandon: true, creation_stamp: stamp, version: 7 }, { abandon: true, creation_stamp: stamp }, { abandon: true }]);
  for (const body of bodies) assert.ok(launchDraftAbandonRequestSchema.safeParse(body).success, JSON.stringify(body));
});

test("launch step keeps byte decoding in the signing verifier and accepts additive plan fields", async () => {
  const plan = { draft_id: id, version: 1, launchpad_original_package_id: address,
    core_original_package_id: address, deployment_fingerprint: "a".repeat(64), extra: true,
    steps: [{ kind: "publish_coin", transaction: "{}", sponsorship: { reservation_id: id, transaction_bytes: "%not base64%" } }] };
  const result = await requestLaunchStep(api(plan), id, 1, address, "publish_coin", null, "sponsored");
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.equal(result.body.steps[0].sponsorship?.transaction_bytes, "%not base64%");
});

for (const step of ["publish_coin", "post_quantum"]) {
  test(`${step} distinguishes an unknown X recipient from an outage before signing`, async () => {
    for (const [code, status, message] of [
      ["creator_x_not_found", 422, /find that X account/],
      ["creator_x_unavailable", 503, /X is temporarily unavailable/],
    ] as const) {
      const requested: string[] = [];
      await assert.rejects(publishLaunch({
        api: { getAccessToken: async () => "token", fetch: async (_url, init) => {
          requested.push(JSON.parse(String(init?.body)).step);
          return Response.json({ error: { code } }, { status });
        } },
        client: {} as ClientWithCoreApi,
        storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
        draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
        postQuantum: step === "post_quantum" ? { worker: address, fee_mist: "1000" } : undefined,
        sign: () => assert.fail("An unresolved recipient cannot be signed"),
      }), { code, message });
      assert.deepEqual(requested, [step]);
    }
  });
}

test("a launch names the price the page showed, and a changed one is reviewed before anything is signed", async () => {
  const terms = { worker: address, fee_mist: "3000000000" };
  const current = { worker: address, fee_mist: "1000000000" };
  // Terms of a newer server: only what its request contract names goes back.
  const newer = { added_later: true };
  for (const [offer, error, named, postQuantum] of [
    [{ launchFee: "2000000000" }, { launch_fee: "5000000000" }, { launch_fee: "2000000000" }, undefined],
    [{}, { launch_fee: "5000000000" }, {}, undefined],
    [{ postQuantum: terms }, { post_quantum: current }, { post_quantum: terms }, current],
    [{ postQuantum: { ...terms, ...newer } }, { post_quantum: { ...current, ...newer } }, { post_quantum: terms }, current],
  ] as const) {
    let sent: Record<string, unknown> = {};
    await assert.rejects(publishLaunch({
      api: { getAccessToken: async () => "token", fetch: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json({ error: { code: "price_changed", ...error } }, { status: 409 });
      } },
      client: {} as ClientWithCoreApi,
      storage: { getItem: () => null, setItem: () => assert.fail("unexpected save"), removeItem: () => assert.fail("unexpected delete") },
      draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {}, ...offer,
      sign: () => assert.fail("a price nobody saw cannot be signed"),
    }), (thrown: unknown) => {
      assert.ok(thrown instanceof LaunchPriceChanged);
      assert.match(thrown.message, /The launch cost changed. Review again to continue. Nothing was sent/);
      assert.deepEqual(thrown.postQuantum, postQuantum);
      return true;
    });
    const { launch_fee, post_quantum } = sent;
    assert.deepEqual({ launch_fee, post_quantum }, { launch_fee: undefined, post_quantum: undefined, ...named });
  }
});

test("the launch refusal rounds the deposit up before any signature", async () => {
  const funding = { kind: "gas", balance_mist: "20000000", gas_mist: "2000000001", launch_mist: "1000000000" };
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({ error: { code: "insufficient_gas", funding } }, { status: 409 }) },
    client: {} as ClientWithCoreApi,
    storage: { getItem: () => null, setItem: () => assert.fail("unexpected save"), removeItem: () => assert.fail("unexpected delete") },
    draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    sign: () => assert.fail("unexpected signing"),
  }), {
    deposit: { address, title: "Deposit 2.99 SUI", quoted: true },
    message: "Unused gas stays in your wallet. Code: insufficient_gas.",
  });
});

test("an older launch refusal reads the signer balance and uses the initial gas reserve", async () => {
  const client = { core: { async getBalance({ owner }: { owner: string }) {
    assert.equal(owner, address);
    return { balance: { balance: "1" } };
  } } } as unknown as ClientWithCoreApi;
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({ error: { code: "insufficient_gas" } }, { status: 409 }) },
    client, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
    draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    sign: () => assert.fail("unexpected signing"),
  }), {
    deposit: { address, title: "Deposit 2 SUI", quoted: true },
    message: "Unused gas stays in your wallet. Code: insufficient_gas.",
  });
});

test("malformed launch plans keep the specific refusal before any wallet or chain call", async () => {
  for (const body of [{}, { draft_id: id, version: 1, launchpad_original_package_id: address, steps: [{ kind: "publish_coin", transaction: "{}" }] }]) {
    let signed = false;
    await assert.rejects(publishLaunch({
      api: api(body), client: {} as ClientWithCoreApi,
      storage: { getItem: () => null, setItem: () => { throw new Error("unexpected checkpoint"); }, removeItem: () => {} },
      draftId: id, version: 1, creator: address, fee: "sponsored", progress: () => {},
      sign: async () => { signed = true; throw new Error("unexpected signing"); },
    }), /: The server returned an invalid launch step\. Code: invalid_response\./);
    assert.equal(signed, false);
  }
});

test("launch verifies the wallet before sponsorship, then refuses altered bytes without signing", async () => {
  for (const wrongSender of [true, false]) {
    const transaction = new Transaction();
    transaction.setSender(wrongSender ? `0x${"b".repeat(64)}` : address);
    transaction.moveCall({ target: `${address}::example::call` });
    const plan = { draft_id: id, version: 1, launchpad_original_package_id: address,
      core_original_package_id: address, deployment_fingerprint: "a".repeat(64),
      steps: [{ kind: "publish_coin", transaction: await transaction.toJSON(), sponsorship: { reservation_id: id, transaction_bytes: "%not base64%" } }] };
    let signed = false;
    await assert.rejects(publishLaunch({
      api: api(plan), client: {} as ClientWithCoreApi,
      storage: { getItem: () => null, setItem: () => { throw new Error("unexpected checkpoint"); }, removeItem: () => {} },
      draftId: id, version: 1, creator: address, fee: "sponsored", progress: () => {},
      sign: async () => { signed = true; throw new Error("unexpected signing"); },
    }), wrongSender ? /The launching wallet changed/ : /The sponsor changed the launch transaction. Nothing was signed/);
    assert.equal(signed, false);
  }
});

test("saved bytes carried past a first-buy change are looked up, and a failed one is rebuilt in the same attempt", async () => {
  const transaction = new Transaction();
  transaction.setSender(address);
  transaction.setGasBudget(1_000_000n);
  transaction.setGasPrice(1_000n);
  transaction.setGasPayment([{ objectId: `0x${"ab".padStart(64, "0")}`, version: "1", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: `${address}::example::call` });
  const built = await transaction.build();
  const saved = { bytes: toBase64(built), digest: TransactionDataBuilder.getDigestFromBytes(built), reservationId: id, package: address, corePackage: address };
  const progress = (carried: boolean) => JSON.stringify({ version: 1, transactions: { publish_coin: { ...saved, ...(carried ? { carried: true } : {}) } } });
  // If the original lands during the funding check, resume its receipt without
  // asking for a deposit or replacing the only saved copy of its digest.
  let lookups = 0;
  const lateReceipt = { core: { getTransaction: async ({ digest }: { digest: string }) => {
    assert.equal(digest, saved.digest);
    if (++lookups === 1) throw new TransactionError("notFound", digest);
    return { $kind: "Transaction", Transaction: { digest } };
  } } } as unknown as ClientWithCoreApi;
  const confirmed = new Error("observed the original receipt");
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({
      error: { code: "insufficient_gas", funding: { kind: "gas", balance_mist: "0", gas_mist: "2000000000", launch_mist: "0" } },
    }, { status: 409 }) },
    client: lateReceipt, draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    storage: { getItem: () => progress(false), setItem: () => assert.fail("unexpected overwrite"), removeItem: () => {} },
    sign: () => assert.fail("unexpected signing"),
    onConfirmed: (_step, digest) => { assert.equal(digest, saved.digest); throw confirmed; },
  }), (error) => error === confirmed);
  // The lookup says those bytes failed on chain.
  const client = { core: { getTransaction: async () => ({ $kind: "FailedTransaction" }) } } as unknown as ClientWithCoreApi;

  // Carried bytes failed for a version the draft moved past: that is not this
  // attempt's news, so the step is built again. The server's answer here is
  // malformed, which is where this attempt stops — after asking for the step.
  for (const [carried, message] of [[true, /invalid launch step/], [false, /failed on-chain/]] as const) {
    const written: string[] = [];
    await assert.rejects(publishLaunch({
      api: api({}), client,
      storage: { getItem: () => progress(carried), setItem: (_key, value) => written.push(value), removeItem: () => {} },
      draftId: id, version: 1, creator: address, fee: "sponsored", progress: () => {},
      sign: async () => { throw new Error("unexpected signing"); },
    }), message, String(carried));
    // Either way the failed step is dropped, so nothing resends those bytes.
    assert.deepEqual(JSON.parse(written.at(-1)!).transactions, {});
  }
});

test("carried bytes this attempt signed and lost on chain are reported, not rebuilt again", async () => {
  const transaction = new Transaction();
  transaction.setSender(address);
  transaction.setGasBudget(1_000_000n);
  transaction.setGasPrice(1_000n);
  transaction.setGasPayment([{ objectId: `0x${"ab".padStart(64, "0")}`, version: "1", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: `${address}::example::call` });
  const built = await transaction.build();
  const digest = TransactionDataBuilder.getDigestFromBytes(built);
  const saved = { bytes: toBase64(built), digest, package: address, corePackage: address, carried: true };
  const plan = { draft_id: id, version: 1, launchpad_original_package_id: address, core_original_package_id: address,
    deployment_fingerprint: "a".repeat(64), steps: [{ kind: "publish_coin", transaction: await transaction.toJSON() }] };
  // Never found by a lookup: the chain's answer to these bytes is the send's
  // own, and it is a failure.
  const client = { core: {
    getTransaction: async () => { throw new TransactionError("notFound", digest); },
    getBalance: async () => ({ balance: { balance: String(10n * MIST_PER_SUI) } }),
    executeTransaction: async () => ({ $kind: "FailedTransaction", FailedTransaction: { digest } }),
    waitForTransaction: async () => ({ $kind: "FailedTransaction", FailedTransaction: { digest } }),
  } } as unknown as ClientWithCoreApi;

  // These bytes failed for this attempt, carried or not: rebuilding the step
  // here would ask the creator to sign and send the same launch a second time.
  let signs = 0;
  await assert.rejects(publishLaunch({
    api: api(plan), client,
    storage: { getItem: () => JSON.stringify({ version: 1, transactions: { publish_coin: saved } }), setItem: () => {}, removeItem: () => {} },
    draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    sign: async (bytes) => {
      signs += 1;
      return { bytes: toBase64(bytes), signature: "sig" };
    },
  }), /failed on-chain/);
  assert.equal(signs, 1);
});

test("a confirmed publishing payment is reconciled without a second signature or a coin checkpoint", async () => {
  const postQuantum = { worker: `0x${"b".repeat(64)}`, fee_mist: "3000000000" };
  const transaction = new Transaction();
  transaction.setSender(address);
  transaction.setGasBudget(1_000_000n);
  transaction.setGasPrice(1_000n);
  transaction.setGasPayment([{ objectId: address, version: "1", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: "0x1::hash::sha3_256", arguments: [transaction.pure.vector("u8", new Uint8Array(32))] });
  const [coin] = transaction.splitCoins(transaction.gas, [BigInt(postQuantum.fee_mist)]);
  transaction.moveCall({ target: "0x2::coin::send_funds", typeArguments: ["0x2::sui::SUI"],
    arguments: [coin, transaction.pure.address(postQuantum.worker)] });
  const digest = TransactionDataBuilder.getDigestFromBytes(await transaction.build());
  const payment = { digest, transaction: await transaction.toJSON() };
  const plan = { draft_id: id, version: 1, ...postQuantum, payment };
  const altered = Transaction.from(payment.transaction);
  altered.transferObjects([altered.gas], postQuantum.worker);
  const tampered = { transaction: await altered.toJSON(), digest: TransactionDataBuilder.getDigestFromBytes(await altered.build()) };
  for (const [response, expected, calls] of [
    [{ ...plan, fee_mist: "3000000001" }, /terms changed/, 1],
    [{ ...plan, payment: { ...payment, digest: "other" } }, /verify the publishing payment/, 1],
    [{ ...plan, payment: tampered }, /verify the publishing payment/, 1],
    [plan, /was refunded/, 2],
  ] as const) {
    let requests = 0;
    await assert.rejects(publishLaunch({
      api: { getAccessToken: async () => "token", fetch: async (_url, init) => {
        assert.equal(JSON.parse(String(init?.body)).prepay, true);
        return Response.json(++requests === 1 ? response : { refunded: true });
      } },
      client: { core: { getTransaction: async () => ({ $kind: "Transaction", Transaction: { digest } }) } } as unknown as ClientWithCoreApi,
      draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {}, postQuantum,
      storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
      sign: () => assert.fail("unexpected signing"),
    }), expected);
    assert.equal(requests, calls);
  }
});

test("only a paid publication resumes once after a 503, without requesting another signature", async () => {
  const ref = { object_id: address, version: "1", digest: "receipt" };
  const delivered = { launchpad_original_package_id: address, coin: {
    coin_type: address + "::night::NIGHT", ticket: ref, currency: ref, sealed_treasury_cap: ref,
  } };
  const registered = new Error("reached registration");
  for (const paymentState of ["paid", "waiting", "legacy", undefined] as const) {
    const calls: string[] = [];
    await assert.rejects(publishLaunch({
      api: { getAccessToken: async () => "token", fetch: async (_url, init) => {
        calls.push(String(init?.body));
        if (calls.length > 1) return Response.json(delivered);
        return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      } },
      client: {} as ClientWithCoreApi, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
      draftId: id, version: 1, creator: address, fee: "wallet", paymentState,
      progress: step => { if (step === "register_currency") throw registered; },
      postQuantum: { worker: address, fee_mist: "3000000000" },
      sign: () => assert.fail("delivery never requests a second payment"),
    }), paymentState === "paid" ? (error: unknown) => error === registered : { code: "service_unavailable" });
    assert.equal(calls.length, paymentState === "paid" ? 2 : 1);
    assert.equal(new Set(calls).size, 1);
  }
});

test("a fresh payment followed by two service failures pauses after a single delivery retry", async () => {
  const terms = { worker: "0x" + "9".repeat(64), fee_mist: "3000000000" };
  const transaction = new Transaction();
  transaction.setSender(address);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(8_000_000);
  transaction.setGasPayment([{ objectId: "0x" + "b".repeat(64), version: "1", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: "0x1::hash::sha3_256", arguments: [transaction.pure.vector("u8", Array(32).fill(1))] });
  const [fee] = transaction.splitCoins(transaction.gas, [transaction.pure.u64(terms.fee_mist)]);
  transaction.moveCall({ target: "0x2::coin::send_funds", typeArguments: ["0x2::sui::SUI"], arguments: [fee!, transaction.pure.address(terms.worker)] });
  const digest = TransactionDataBuilder.getDigestFromBytes(await transaction.build());
  const payment = { digest, transaction: await transaction.toJSON() };
  let signs = 0, sends = 0, requests = 0;
  const client = { core: {
    getTransaction: async () => { throw new TransactionError("notFound", digest); },
    getBalance: async () => ({ balance: { balance: "8000000000" } }),
    executeTransaction: async () => { sends++; return { $kind: "Transaction" }; },
    waitForTransaction: async () => ({ $kind: "Transaction", Transaction: { digest } }),
  } } as unknown as ClientWithCoreApi;
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => ++requests === 1
      ? Response.json({ ...terms, draft_id: id, version: 1, payment })
      : Response.json({ error: { code: "service_unavailable" } }, { status: 503 }) },
    client, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
    draftId: id, version: 1, creator: address, fee: "wallet", postQuantum: terms, progress: () => {},
    sign: async bytes => { signs++; return { bytes: toBase64(bytes), signature: "test" }; },
  }), { code: "service_unavailable" });
  assert.deepEqual({ signs, sends, requests }, { signs: 1, sends: 1, requests: 3 });
});

test("draft and list reads ask for launch recovery, and older answers without it still parse", async () => {
  const urls: string[] = [];
  const seen = (body: unknown) => ({ getAccessToken: async () => "token", fetch: async (url: RequestInfo | URL) => { urls.push(String(url)); return Response.json(body); } });
  const list = await fetchLaunchDrafts(seen({ drafts: [] }));
  const read = await fetchLaunchDraft(seen(draft), id);
  await saveLaunchDraft(seen(draft), id, 1, draft.draft, {});
  await requestLaunchStep(seen({}), id, 1, address, "create_launch", null, "wallet");
  for (const url of urls) assert.equal(new URL(url, "https://blast.test").searchParams.get("launch_recovery"), "1", url);
  // A backend that ignores the flag answers exactly as before.
  assert.equal(list.status, "ok");
  assert.equal(read.status, "ok");
  if (list.status === "ok") assert.equal(list.body.recovered, undefined);
  if (read.status === "ok") assert.equal(read.body.recovery, undefined);
});

test("recovery figures parse, and a recovery this client can't read never stops the draft or the list", async () => {
  const digest = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const recovery = {
    unresolved: 1,
    recovered: { kind: "launch", digest, coin_type: `${address}::pip::PIP`, launch_id: address, first_buy: { executed: 2, requested: 1 }, reason: "first_buy_changed", recovered_at_ms: 5 },
    refund: { fee_mist: "5000000000", recipient: address, payment_digest: digest, refund_digest: digest, refunded_at_ms: 6 },
  };
  const recoveryOf = async (value: unknown) => {
    const read = await fetchLaunchDraft(api({ ...draft, recovery: value }), id);
    assert.equal(read.status, "ok", "the draft always loads");
    return read.status === "ok" ? read.body.recovery : null;
  };
  assert.deepEqual(await recoveryOf(recovery), recovery);
  // A reason added later is still a reason.
  assert.equal((await recoveryOf({ ...recovery, recovered: { ...recovery.recovered, reason: "expired_wallet_fee" } }))?.recovered?.reason, "expired_wallet_fee");
  // A part it can't read drops that part only; a recovery it can't read drops the recovery.
  assert.deepEqual(await recoveryOf({ ...recovery, refund: { ...recovery.refund, fee_mist: "0" } }), { unresolved: 1, recovered: recovery.recovered, refund: undefined });
  assert.deepEqual(await recoveryOf({ ...recovery, recovered: { ...recovery.recovered, digest: "?" } }), { unresolved: 1, recovered: undefined, refund: recovery.refund });
  // A field added later is left out: a refund is never hidden over one.
  assert.deepEqual(await recoveryOf({ ...recovery, extra: true, refund: { ...recovery.refund, extra: true } }), recovery);
  for (const bad of [{ ...recovery, unresolved: 17 }, "recovery"]) assert.equal(await recoveryOf(bad), undefined);

  const item = { draft_id: id, symbol: "PIP", kind: "coin", coin_type: `${address}::pip::PIP`, launch_id: null, digest, adopted: true, at_ms: 7 };
  const recoveredOf = async (value: unknown) => {
    const list = await fetchLaunchDrafts(api({ drafts: [], recovered: value }));
    assert.equal(list.status, "ok", "the list always loads");
    return list.status === "ok" ? list.body.recovered : null;
  };
  assert.deepEqual(await recoveredOf([item]), [item]);
  assert.equal(await recoveredOf(Array(6).fill(item)), undefined);
  assert.equal(await recoveredOf([{ ...item, kind: "pool" }]), undefined);
});
