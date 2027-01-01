import assert from "node:assert/strict";
import test from "node:test";

import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { launchGasReserve } from "@blast/core/web/contracts/launch.ts";
import { blankLaunchDraft } from "@blast/core/modules/social/launch/model.ts";

import { LaunchFundingError } from "./launch-funding.ts";
import { assertGasCovered, launchReceipt, publishLaunch, recordConfirmedLaunch, refusalMessage } from "./launch-publish-flow.ts";

const CREATOR = `0x${"c1".repeat(32)}`;

test("a new device verifies the owning draft’s creation digest without preparing another transaction", async () => {
  const pkg = `0x${"a1".repeat(32)}`;
  const launchId = `0x${"b1".repeat(32)}`;
  const bytes = Uint8Array.of(1, 2, 3);
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const progress = { creator: CREATOR, create_launch: { digest, package: pkg } };
  const transaction = {
    digest,
    effects: { status: { success: true }, changedObjects: [{
      idOperation: "Created", objectId: launchId, outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } },
    }] },
    objectTypes: { [launchId]: `${pkg}::launch::Launch<${pkg}::coin::COIN,0x2::sui::SUI>` },
  };
  let online = false;
  let indexed = false;
  const client = { core: { async getTransaction({ digest }: { digest: string }) {
    assert.equal(digest, progress.create_launch.digest);
    if (!online) throw new Error("offline");
    if (!indexed) throw new TransactionError("notFound", digest);
    return { $kind: "Transaction", Transaction: transaction };
  } } } as unknown as ClientWithCoreApi;
  const storage = { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() };
  const input = { creator: CREATOR, draftId: "draft", version: 1, storage, client };
  await assert.rejects(launchReceipt(input, progress), /offline/);
  online = true;
  await assert.rejects(launchReceipt({ ...input, creator: pkg }, progress), /original launching wallet/);
  assert.deepEqual(await launchReceipt(input, progress), { launchId: null, coinPublished: false, unconfirmed: true });
  indexed = true;
  assert.deepEqual(await launchReceipt(input, progress), { launchId });

  // Another tab saved creation after the server read. Only a matching local digest counts.
  const partial = { creator: CREATOR };
  const saved = { ...progress.create_launch, bytes: toBase64(bytes) };
  const checkpoint = (step: typeof saved) => ({
    ...input, storage: { ...storage, getItem: () => JSON.stringify({ version: 1, transactions: { create_launch: step } }) },
  });
  assert.deepEqual(await launchReceipt(checkpoint(saved), partial), { launchId });
  await assert.rejects(launchReceipt(checkpoint({ ...saved, digest: "invalid" }), partial), /invalid/);
  assert.deepEqual(await launchReceipt(checkpoint({ ...saved, digest: "invalid" }), progress), { launchId });
});

test("a launch signed here that landed is found after another device replaced it", async () => {
  const pkg = `0x${"a1".repeat(32)}`;
  const launchId = `0x${"b1".repeat(32)}`;
  const bytes = Uint8Array.of(1, 2, 3);
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const replacement = TransactionDataBuilder.getDigestFromBytes(Uint8Array.of(4, 5, 6));
  const client = { core: { async getTransaction({ digest: asked }: { digest: string }) {
    if (asked !== digest) throw new TransactionError("notFound", asked);
    return { $kind: "Transaction", Transaction: {
      digest,
      effects: { status: { success: true }, changedObjects: [{
        idOperation: "Created", objectId: launchId, outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } },
      }] },
      objectTypes: { [launchId]: `${pkg}::launch::Launch<${pkg}::coin::COIN,0x2::sui::SUI>` },
    } };
  } } } as unknown as ClientWithCoreApi;
  const saved = JSON.stringify({ version: 1, transactions: { create_launch: { digest, package: pkg, bytes: toBase64(bytes) } } });
  const storage = { getItem: () => saved, setItem: () => assert.fail(), removeItem: () => assert.fail() };
  const input = { creator: CREATOR, draftId: "draft", version: 1, storage, client };
  assert.deepEqual(await launchReceipt(input, { creator: CREATOR, create_launch: { digest: replacement, package: pkg } }), { launchId });
});

/** A transaction already resolved by the server: only its gas budget matters here. */
function planned(budget: bigint | null): Transaction {
  const transaction = new Transaction();
  transaction.setSender(CREATOR);
  if (budget !== null) transaction.setGasBudget(budget);
  return transaction;
}

function wallet(balance: bigint | Error): ClientWithCoreApi {
  return {
    core: {
      async getBalance({ owner, coinType }: { owner: string; coinType: string }) {
        assert.equal(owner, CREATOR);
        assert.equal(coinType, "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI");
        if (balance instanceof Error) throw balance;
        return { balance: { balance: String(balance) } };
      },
    },
  } as unknown as ClientWithCoreApi;
}

test("a wallet short of the launch's network fee is told the amount before anything is signed", async () => {
  const budget = 1_080_000_000n;

  await assert.rejects(
    assertGasCovered(wallet(0n), CREATOR, planned(budget), "publish_coin"),
    { deposit: { address: CREATOR, title: "Deposit 2 SUI", quoted: true }, message: "Unused gas stays in your wallet. Code: insufficient_gas." },
  );
  await assert.rejects(
    assertGasCovered(wallet(1_000_000_000n), CREATOR, planned(budget), "publish_coin"),
    { deposit: { address: CREATOR, title: "Deposit 1 SUI", quoted: true }, message: "Unused gas stays in your wallet. Code: insufficient_gas." },
  );

  // Enough, exactly enough, no budget to check, and a balance that cannot be
  // read all let the launch go on: the server built this against the same coins.
  await assertGasCovered(wallet(2_000_000_000n), CREATOR, planned(budget), "publish_coin");
  await assertGasCovered(wallet(budget), CREATOR, planned(budget), "create_launch");
  await assertGasCovered(wallet(0n), CREATOR, planned(null), "publish_coin");
  await assertGasCovered(wallet(new Error("fullnode unavailable")), CREATOR, planned(budget), "publish_coin");
});

test("registering the coin asks only for its gas, not the launch's own SUI", async () => {
  const budget = 1_000_000_000n;
  const launch = 5_000_000_000n;
  const gas = launchGasReserve("register_currency", budget);

  // A wallet holding just the gas registers the coin; the same wallet is told
  // to top up for the launch's own SUI only at the step that spends it.
  await assertGasCovered(wallet(gas), CREATOR, planned(budget), "register_currency", launch);
  await assert.rejects(assertGasCovered(wallet(gas), CREATOR, planned(budget), "create_launch", launch), LaunchFundingError);
  await assert.rejects(assertGasCovered(wallet(gas - 1n), CREATOR, planned(budget), "register_currency", launch), LaunchFundingError);
});

test("a refused launch step says what happened and what to do, and never credits Blast with the fee", () => {
  assert.equal(refusalMessage("dry_run_failed", {}), "Sui would reject this launch, so nothing was signed. Check your first buy and amounts, then retry.");
  assert.equal(refusalMessage("rate_limited", { reason: "daily_limit" }), "You’ve reached today’s launch limit. Try again after 00:00 UTC.");
  assert.equal(refusalMessage("budget_exceeded", {}), "Launching is limited right now. Try again shortly.");
  assert.equal(refusalMessage("busy", {}), "Blast is busy right now. This step didn’t start. Resume to go on.");
  // The coin exists and only its next step has to wait: that is not a failure.
  assert.equal(refusalMessage("service_unavailable", { reason: "step_saved" }), "This step is taking longer than usual. Resume to go on.");
  // The creator pays launch gas (owner ruling 2026-12-05), so no launch copy offers a Blast-paid fee.
  for (const code of ["insufficient_gas", "dry_run_failed", "rate_limited", "budget_exceeded", "service_unavailable", "anything_else"]) {
    assert.doesNotMatch(refusalMessage(code, {}), /Blast-paid|Blast pays|we pay/i);
  }
  // A refusal the creator must act on never promises that waiting fixes it.
  for (const code of ["insufficient_gas", "dry_run_failed"]) {
    assert.doesNotMatch(refusalMessage(code, {}), /in a moment|shortly|try again later/i);
  }
});

/**
 * Our own check on the SDK (@mysten/sui 3.0.1), because a creator-paid step
 * signs bytes rebuilt in the browser while the server saved the digest of its
 * own: the JSON round trip has to be byte-exact or the two disagree about which
 * transaction this step is. A dependency bump that breaks it fails here.
 */
test("a resolved publish transaction survives the server's JSON round trip byte for byte", async () => {
  const transaction = new Transaction();
  transaction.setSender(CREATOR);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(1_080_000_000n);
  transaction.setGasPayment([{ objectId: `0x${"a1".repeat(32)}`, version: "12", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  const [cap] = transaction.publish({ modules: [toBase64(new Uint8Array([1, 2, 3, 4, 5]))], dependencies: [`0x${"0".repeat(63)}1`, `0x${"0".repeat(63)}2`] });
  transaction.moveCall({ target: "0x2::package::make_immutable", arguments: [cap!] });

  // What the server pins and saves (`preparePublication`).
  const bytes = await transaction.build();
  const json = await Transaction.from(bytes).toJSON();
  // What the browser signs and submits from that plan.
  const rebuilt = await Transaction.from(json).build();

  assert.equal(toBase64(rebuilt), toBase64(bytes));
  assert.equal(TransactionDataBuilder.getDigestFromBytes(rebuilt), TransactionDataBuilder.getDigestFromBytes(bytes));
  // And the budget the shortfall is measured against survives it too.
  assert.equal(Transaction.from(json).getData().gasData.budget, "1080000000");
});

/**
 * The shape the node pins when it selects the gas itself: a `Validity` window
 * with an `allowedProposers` set. A review probing mainnet at epoch 1332 saw
 * this for every funded sender it tried, address-balance and coin-held alike,
 * and saw payment refs pinned alongside the window rather than omitted. Both
 * must round trip, window included, or the browser and the server disagree
 * about which bytes were signed.
 */
test("so does the node-selected shape: a Validity window with allowed proposers", async () => {
  const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const roundTrips = async (payment: { objectId: string; version: string; digest: string }[]) => {
    const transaction = new Transaction();
    transaction.setSender(CREATOR);
    transaction.setGasPrice(1_000);
    transaction.setGasBudget(1_099_526_800n);
    transaction.setGasPayment(payment);
    transaction.setExpiration({ Validity: { minEpoch: "1332", maxEpoch: "1333", minTimestamp: null, maxTimestamp: null, chain: DIGEST, nonce: 7, allowedProposers: { epoch: "1332", proposers: [4, 8, 73] } } });
    const [cap] = transaction.publish({ modules: [toBase64(new Uint8Array([1, 2, 3, 4, 5]))], dependencies: [`0x${"0".repeat(63)}1`] });
    transaction.moveCall({ target: "0x2::package::make_immutable", arguments: [cap!] });

    const bytes = await transaction.build();
    const json = await Transaction.from(bytes).toJSON();
    const rebuilt = await Transaction.from(json).build();

    assert.equal(toBase64(rebuilt), toBase64(bytes));
    assert.equal(TransactionDataBuilder.getDigestFromBytes(rebuilt), TransactionDataBuilder.getDigestFromBytes(bytes));
    // The window and its proposer set survive, so nothing about who may execute
    // these bytes is quietly dropped between the server and the wallet.
    assert.deepEqual(Transaction.from(json).getData().expiration, transaction.getData().expiration);
  };

  await roundTrips([{ objectId: `0x${"c".repeat(64)}`, version: "7", digest: DIGEST }]);
  await roundTrips([]);
});

test("a launch an earlier approval already created is recorded, never signed again", async () => {
  const draftId = "00000000-0000-4000-8000-000000000601";
  const launchId = `0x${"d1".repeat(32)}`;
  const digest = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6500, pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
    quotes: ["0x2::sui::SUI"], cetus_tiers: null, bluefin_options: { status: "unavailable" },
  };
  const recordedDraft = {
    draft_id: draftId, version: 3, created_at_ms: 1, updated_at_ms: 2, draft: { ...blankLaunchDraft("0x2::sui::SUI"), first_buy: 2 },
    logo_url: null, cover: null, publishing: true, published_launch_id: launchId, issues: [], rules,
    recovery: { unresolved: 0, recovered: {
      kind: "launch", digest, coin_type: `${launchId}::pip::PIP`, launch_id: launchId,
      first_buy: { executed: 2, requested: 1 }, reason: "first_buy_changed", recovered_at_ms: 3,
    } },
  };
  let body: unknown = recordedDraft;
  const requests: string[] = [];
  const removed: string[] = [];
  const recorded: unknown[] = [];
  const run = (refusal: Record<string, unknown>) => publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async (url, init) => {
      const path = new URL(String(url), "https://blast.test").pathname;
      requests.push(`${init?.method} ${path} ${String(init?.body)}`);
      if (path.endsWith("/publish")) return Response.json({ error: { code: "draft_published", ...refusal } }, { status: 409 });
      return Response.json(body);
    } },
    client: {} as ClientWithCoreApi,
    storage: { getItem: () => null, setItem: () => assert.fail("nothing to checkpoint"), removeItem: (key) => removed.push(key) },
    draftId, version: 2, creator: CREATOR, fee: "wallet", progress: () => {},
    sign: () => assert.fail("an existing launch is never signed for"),
    recorded: (draft) => recorded.push(draft),
  });

  // The server names the launch: the flow records it as a confirmed creation would be, and signs nothing.
  assert.equal(await run({ published_launch_id: launchId }), launchId);
  assert.equal(requests.length, 2);
  assert.equal(requests[1], `POST /api/social/me/launches/${draftId}/published {"launch_id":"${launchId}"}`);
  assert.deepEqual(recorded, [recordedDraft], "the page gets the recorded draft, recovery figures and all");
  assert.equal(removed.length, 1, "the saved progress for bytes that never landed is dropped");

  // A record that cannot save keeps the creator from launching again.
  requests.length = 0;
  body = {};
  await assert.rejects(run({ published_launch_id: launchId }), /banner and links couldn’t save yet/);
  assert.equal(requests.length, 2);

  // Without a launch id, or with a malformed one, it is the refusal it always was.
  for (const refusal of [{}, { published_launch_id: "0x1" }]) {
    requests.length = 0;
    await assert.rejects(run(refusal), /already created, from this draft on another device/);
    assert.equal(requests.length, 1, "nothing is recorded on a guess");
  }
  assert.equal(recorded.length, 1);
});

test("a recorded launch leaves unlanded create_launch bytes unsigned and unsaved", async () => {
  const draftId = "00000000-0000-4000-8000-000000000602";
  const launchId = `0x${"d2".repeat(32)}`;
  const pkg = `0x${"a1".repeat(32)}`;
  const transaction = new Transaction();
  transaction.setSender(CREATOR);
  transaction.setGasBudget(1_000_000n);
  transaction.setGasPrice(1_000n);
  transaction.setGasPayment([{ objectId: `0x${"ab".padStart(64, "0")}`, version: "1", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" }]);
  transaction.moveCall({ target: `${pkg}::example::call` });
  const built = await transaction.build();
  const saved = { bytes: toBase64(built), digest: TransactionDataBuilder.getDigestFromBytes(built), package: pkg, corePackage: pkg };
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6500, pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
    quotes: ["0x2::sui::SUI"], cetus_tiers: null, bluefin_options: { status: "unavailable" },
  };
  const recordedDraft = {
    draft_id: draftId, version: 3, created_at_ms: 1, updated_at_ms: 2, draft: blankLaunchDraft("0x2::sui::SUI"),
    logo_url: null, cover: null, publishing: true, published_launch_id: launchId, issues: [], rules,
  };
  const lookups: string[] = [];
  const removed: string[] = [];
  const launched = await publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async (url) => new URL(String(url), "https://blast.test").pathname.endsWith("/publish")
      ? Response.json({ error: { code: "draft_published", published_launch_id: launchId } }, { status: 409 })
      : Response.json(recordedDraft) },
    // The saved creation bytes never landed: whatever is asked of the chain, they are not there.
    client: { core: { getTransaction: async ({ digest }: { digest: string }) => {
      lookups.push(digest);
      throw new TransactionError("notFound", digest);
    } } } as unknown as ClientWithCoreApi,
    storage: {
      getItem: () => JSON.stringify({ version: 2, transactions: { create_launch: saved } }),
      setItem: () => assert.fail("nothing is checkpointed over the recorded launch"),
      removeItem: (key) => removed.push(key),
    },
    draftId, version: 2, creator: CREATOR, fee: "wallet", progress: () => {},
    sign: () => assert.fail("the unlanded bytes are never signed"),
  });
  assert.equal(launched, launchId);
  assert.equal(removed.length, 1, "the progress holding those bytes is dropped once the launch is recorded");
  assert.ok(lookups.every((digest) => digest === saved.digest), "nothing else is looked up");
});

test("a record naming another launch is refused, never taken as this one", async () => {
  const draftId = "00000000-0000-4000-8000-000000000603";
  const launchId = `0x${"d3".repeat(32)}`;
  const rules = {
    meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
    creation_fee: "0", protocol_fee_share_bps: 6500, pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
    quotes: ["0x2::sui::SUI"], cetus_tiers: null, bluefin_options: { status: "unavailable" },
  };
  const other = {
    draft_id: draftId, version: 3, created_at_ms: 1, updated_at_ms: 2, draft: blankLaunchDraft("0x2::sui::SUI"),
    logo_url: null, cover: null, publishing: true, published_launch_id: `0x${"e3".repeat(32)}`, issues: [], rules,
  };
  await assert.rejects(recordConfirmedLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json(other) },
    storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail("progress stays until this launch is recorded") },
    draftId, creator: CREATOR, recorded: () => assert.fail("another launch's draft is not adopted"),
  }, launchId), { code: "draft_published", message: /recorded as another launch/ });
});

test("a refunded publication says what to do for the server that answered it", async () => {
  const terms = { worker: `0x${"b".repeat(64)}`, fee_mist: "3000000000" };
  for (const [refundsToDraft, words] of [[true, /You can edit and launch again\./], [false, /Start a new draft\./]] as const) {
    await assert.rejects(publishLaunch({
      api: { getAccessToken: async () => "token", fetch: async () => Response.json({ refunded: true }) },
      client: {} as ClientWithCoreApi, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
      draftId: "00000000-0000-4000-8000-000000000604", version: 1, creator: CREATOR, fee: "wallet", progress: () => {},
      postQuantum: terms, paymentState: "paid", refundsToDraft, sign: () => assert.fail(),
    }), words);
  }
});

test("a full server after the fee was paid never reads as a step that didn’t start", async () => {
  const terms = { worker: `0x${"b".repeat(64)}`, fee_mist: "3000000000" };
  await assert.rejects(publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({ error: { code: "busy" } }, { status: 503 }) },
    client: {} as ClientWithCoreApi, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
    draftId: "00000000-0000-4000-8000-000000000605", version: 1, creator: CREATOR, fee: "wallet", progress: () => {},
    postQuantum: terms, paymentState: "paid", refundsToDraft: true, sign: () => assert.fail(),
  }), { code: "busy", message: /couldn’t confirm delivery to your wallet/ });
});

test("the one repeat after a paid fee waits as long as the server asked", async (t) => {
  const waits: number[] = [];
  t.mock.method(globalThis, "setTimeout", (end: () => void, ms: number) => { waits.push(ms); queueMicrotask(end); return 0; });
  const publish = (retryAfter: string | null) => publishLaunch({
    api: { getAccessToken: async () => "token", fetch: async () => Response.json({ error: { code: "service_unavailable" } }, { status: 503, headers: retryAfter ? { "retry-after": retryAfter } : {} }) },
    client: {} as ClientWithCoreApi, storage: { getItem: () => null, setItem: () => assert.fail(), removeItem: () => assert.fail() },
    draftId: "00000000-0000-4000-8000-000000000606", version: 1, creator: CREATOR, fee: "wallet", progress: () => {},
    postQuantum: { worker: `0x${"b".repeat(64)}`, fee_mist: "3000000000" }, paymentState: "paid", refundsToDraft: true, sign: () => assert.fail(),
  });
  await assert.rejects(publish(null), { code: "service_unavailable" });
  await assert.rejects(publish("5"), { code: "service_unavailable" });
  assert.deepEqual(waits, [1_000, 5_000]);
});
