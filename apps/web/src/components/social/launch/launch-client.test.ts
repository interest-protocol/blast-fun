import assert from "node:assert/strict";
import test from "node:test";
import { Transaction } from "@mysten/sui/transactions";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { toBase64 } from "@mysten/sui/utils";
import { blankLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { launchDraftResponseSchema } from "@blast/core/modules/social/contracts/launch.ts";
import { fetchLatestLaunchDraft, fetchLaunchDraft, requestLaunchStep } from "./launch-client.ts";
import { publishLaunch } from "./launch-publish-flow.ts";
import { readLatestLaunchDraft } from "#web/lib/backend-api/latest-launch-draft.ts";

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
const legacyList = { drafts: [{ draft_id: id, version: 1, updated_at_ms: 2, name: "", symbol: "", logo_url: null }] };
const listUrl = "https://dev.blast.test/api/social/me/launches?creator_fee_recipient=1";
const resumeUrl = `${listUrl}&resume=true`;

test("launch reads accept unfinished stored drafts and reject malformed nested rules", async () => {
  const result = await fetchLaunchDraft(api(draft), id);
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.deepEqual(result.body, draft);
  const bad = await fetchLaunchDraft(api({ ...draft, rules: { ...rules, creation_fee: 1 } }), id);
  assert.equal(bad.status, "error");
  assert.ok(!launchDraftResponseSchema.safeParse({ ...draft, draft: { ...draft.draft, first_buy: 0.00001 } }).success);
});

test("Launch resumes a versioned draft in one browser request against the legacy backend", async () => {
  const browserPaths: string[] = [];
  const upstreamPaths: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(new URL(String(input), resumeUrl), init);
    browserPaths.push(request.url);
    request.headers.set("cookie", "blast_session=test");
    request.headers.set("if-none-match", '"composed"');
    return readLatestLaunchDraft(request, async (incoming) => {
      upstreamPaths.push(incoming.url);
      assert.equal(incoming.headers.get("authorization"), "Bearer token");
      assert.equal(incoming.headers.get("cookie"), "blast_session=test");
      assert.equal(incoming.headers.has("if-none-match"), false);
      return Response.json(upstreamPaths.length === 1 ? legacyList : draft);
    });
  };
  const result = await fetchLatestLaunchDraft({ ...api(null), fetch });
  assert.deepEqual(result, { status: "ok", body: draft, httpStatus: 200 });
  assert.deepEqual(browserPaths, [resumeUrl]);
  assert.deepEqual(upstreamPaths, [listUrl, `https://dev.blast.test/api/social/me/launches/${id}?creator_fee_recipient=1`]);
});

test("a rolling deploy can still load the draft through the old web adapter", async () => {
  const paths: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    paths.push(String(input));
    return Response.json(paths.length === 1 ? legacyList : draft);
  };
  const result = await fetchLatestLaunchDraft({ ...api(null), fetch });
  assert.deepEqual(result, { status: "ok", body: draft, httpStatus: 200 });
  assert.equal(paths.length, 2);
});

test("the launch adapter preserves refusals and only an authenticated empty result starts fresh", async () => {
  let emptyCalls = 0;
  const empty = await readLatestLaunchDraft(new Request(resumeUrl), async () => {
    emptyCalls++;
    return Response.json({ drafts: [] });
  });
  assert.equal(emptyCalls, 1);
  assert.equal(empty.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await empty.json(), { draft: null });
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [429, "rate_limited"]] as const) {
    const refusal = Response.json({ error: { code } }, { status, headers: { "Retry-After": "9", "X-Request-ID": "refusal-trace", "CDN-Cache-Control": "public, max-age=60" } });
    let calls = 0;
    const output = await readLatestLaunchDraft(new Request(resumeUrl), async () => {
      calls++;
      return refusal;
    });
    assert.equal(calls, 1);
    assert.equal(output.status, status);
    assert.equal(output.headers.get("cache-control"), "private, no-store");
    assert.equal(output.headers.has("cdn-cache-control"), false);
    assert.equal(output.headers.get("retry-after"), "9");
    assert.equal(output.headers.get("x-request-id"), "refusal-trace");
    assert.deepEqual(await output.json(), { error: { code } });
  }
  const bad = await readLatestLaunchDraft(new Request(resumeUrl), async () => Response.json({ drafts: [{ draft_id: "../settings" }] }));
  assert.equal(bad.status, 502);
  assert.deepEqual(await bad.json(), { error: { code: "invalid_response" } });
  const html = await readLatestLaunchDraft(new Request(resumeUrl), async () =>
    new Response("<html>", { headers: { "Content-Type": "text/html", "Set-Cookie": "blast_session=; Max-Age=0" } }));
  assert.equal(html.status, 502);
  assert.equal(html.headers.get("content-type"), "application/json");
  assert.equal(html.headers.has("set-cookie"), false);
});

test("a failed or aborted legacy detail read never creates a fresh launch", async () => {
  const controller = new AbortController();
  const canceled = new Request(resumeUrl, { signal: controller.signal });
  let calls = 0;
  const aborted = await readLatestLaunchDraft(canceled, async () => {
    calls++;
    controller.abort();
    return Response.json(legacyList);
  });
  assert.equal(calls, 1);
  assert.equal(aborted.status, 503);

  const missing = Response.json({ error: { code: "not_found" } }, { status: 404, headers: { "X-Request-ID": "detail-trace" } });
  const result = await readLatestLaunchDraft(new Request(resumeUrl), async (incoming) =>
    incoming.url === listUrl ? Response.json(legacyList) : missing);
  assert.equal(result.status, 404);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await result.json(), { error: { code: "not_found" } });
  assert.equal(result.headers.get("x-request-id"), "detail-trace");
});

test("an interrupted body or canceled empty reply remains unavailable", async () => {
  const controller = new AbortController();
  const canceledEmpty = await readLatestLaunchDraft(new Request(resumeUrl, { signal: controller.signal }), async () => {
    controller.abort();
    return Response.json({ drafts: [] });
  });

  const interruptedBody = await readLatestLaunchDraft(new Request(resumeUrl), async (incoming) => {
    if (incoming.url === listUrl) return Response.json(legacyList);
    const body = new ReadableStream({
      start(stream) { stream.error(new DOMException("Interrupted", "AbortError")); },
    });
    return new Response(body, { headers: { "X-Request-ID": "detail-trace" } });
  });

  for (const result of [canceledEmpty, interruptedBody]) {
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.equal(result.headers.get("retry-after"), "5");
    assert.deepEqual(await result.json(), { error: { code: "service_unavailable" } });
  }
  assert.equal(interruptedBody.headers.get("x-request-id"), "detail-trace");
});

test("launch step keeps byte decoding in the signing verifier and accepts additive plan fields", async () => {
  const plan = { draft_id: id, version: 1, launchpad_original_package_id: address,
    core_original_package_id: address, deployment_fingerprint: "a".repeat(64), extra: true,
    steps: [{ kind: "publish_coin", transaction: "{}", sponsorship: { reservation_id: id, transaction_bytes: "%not base64%" } }] };
  const result = await requestLaunchStep(api(plan), id, 1, address, "publish_coin", null, "sponsored");
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.equal(result.body.steps[0].sponsorship?.transaction_bytes, "%not base64%");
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

test("a wallet-paid launch step is built, signed and sent by the creator, with no sponsor", async () => {
  // The creator pays launch gas (owner ruling 2026-12-05): the server answers a
  // resolved transaction with no sponsorship, and the browser submits it itself.
  const transaction = new Transaction();
  transaction.setSender(address);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(1_080_000_000n);
  transaction.setGasPayment([{ objectId: `0x${"c".repeat(64)}`, version: "7", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: `${address}::example::call` });
  const own = await transaction.build();
  const plan = { draft_id: id, version: 1, launchpad_original_package_id: address,
    core_original_package_id: address, deployment_fingerprint: "a".repeat(64),
    steps: [{ kind: "publish_coin", transaction: await transaction.toJSON() }] };
  const calls: string[] = [];
  const saved: string[] = [];
  const failed = { $kind: "FailedTransaction", FailedTransaction: { digest: "failed" } };
  const client = {
    core: {
      async getTransaction({ digest }: { digest: string }) { throw new TransactionError("notFound", digest); },
      async executeTransaction({ transaction: bytes }: { transaction: Uint8Array }) {
        calls.push(`execute ${toBase64(bytes)}`);
        return failed;
      },
      async waitForTransaction() { return failed; },
    },
  } as unknown as ClientWithCoreApi;

  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async (url, init) => {
      calls.push(`fetch ${String(url)} ${JSON.parse(String(init?.body)).fee}`);
      return Response.json(plan);
    } },
    client,
    storage: { getItem: () => null, setItem: (_key, value) => { saved.push(value); }, removeItem: () => {} },
    draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    sign: async (bytes) => {
      calls.push(`sign ${toBase64(bytes)}`);
      return { bytes: toBase64(bytes), signature: "signature" };
    },
  }), /failed on-chain/);

  // One plan request, the server's own bytes signed and sent to Sui, and no sponsor call.
  assert.deepEqual(calls, [
    `fetch /api/social/me/launches/${id}/publish?creator_fee_recipient=1 wallet`,
    `sign ${toBase64(own)}`,
    `execute ${toBase64(own)}`,
  ]);
  const checkpoint = JSON.parse(saved[0]!) as { transactions: { publish_coin: Record<string, unknown> } };
  assert.equal(checkpoint.transactions.publish_coin.bytes, toBase64(own));
  assert.equal(checkpoint.transactions.publish_coin.reservationId, undefined);
});

test("a refused launch step names its reason, so a sponsor's gas cap is not a bare dry_run_failed", async () => {
  const refuse = (error: Record<string, unknown>) => publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({ error }, { status: 422 }) },
    client: {} as ClientWithCoreApi,
    storage: { getItem: () => null, setItem: () => { throw new Error("unexpected checkpoint"); }, removeItem: () => {} },
    draftId: id, version: 1, creator: address, fee: "wallet", progress: () => {},
    sign: async () => { throw new Error("unexpected signing"); },
  });

  await assert.rejects(refuse({ code: "dry_run_failed", move_abort: null, reason: "gas_cap_exceeded" }), {
    message: "This launch’s network fee is more than Blast covers, so nothing was signed. Reload and launch again to pay it from your wallet. Code: dry_run_failed/gas_cap_exceeded.",
  });
  await assert.rejects(refuse({ code: "insufficient_gas" }), {
    message: "Add SUI to this wallet to cover the network fees, then launch again. Code: insufficient_gas.",
  });
  // Only published reasons reach the screen; any other server text stays off it.
  await assert.rejects(refuse({ code: "dry_run_failed", reason: "node said <b>no</b>" }), {
    message: "Sui would reject this launch, so nothing was signed. Check your first buy and amounts, then retry. Code: dry_run_failed.",
  });
});
