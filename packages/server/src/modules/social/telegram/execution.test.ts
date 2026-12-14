import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import {
  decodeLaunchObject,
  launchId,
  launchpadEventBcs,
  previewBuy,
  previewSell,
} from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";
import { isValidTransactionSignature } from "@mysten/sui/verify";
import { parseUnits } from "ethers";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import {
  createTradeFixtureChain,
  TRADE_LAUNCH_ID,
  TRADE_MEME_TYPE,
} from "../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import {
  fixtureSharedContent,
  runtimeFor,
} from "../../../../../core/test/fixtures/modules/launchpad-coin/deployment-runtime.ts";
import { createExecutionWithClient, reviewedMinimum, reconcileExecution } from "./execution.ts";
import type { Order } from "./manual-store.ts";
import { createBlastMarket, type Market } from "./market.ts";

const deployment = getBlastDeployment("mainnet");
const original = deployment.packages.launchpad.originalPackageId;
const id = launchId(launchpadDeployment(deployment), TRADE_MEME_TYPE);

async function fixture(side: Order["side"] = "buy") {
  const key = Ed25519Keypair.generate();
  const wallet = { walletId: "test", address: key.toSuiAddress() };
  const chain = createTradeFixtureChain();
  const { object } = await chain.client.core.getObject({
    objectId: TRADE_LAUNCH_ID,
    include: { content: true },
  });
  const decoded = decodeLaunchObject(
    {
      objectId: TRADE_LAUNCH_ID,
      content: object.content,
      mutable: true,
      initialSharedVersion: "12",
      type: object.type.replace(/^0x[^:]+/, original),
    },
    original,
  );
  const launch = { ...decoded, objectId: id };
  const market: Market = {
    launch,
    launchId: id,
    symbol: "TOAD",
    coinType: TRADE_MEME_TYPE,
    lifecycle: "Live",
    decimals: 9,
    checkpoint: "10",
    asOf: new Date().toISOString(),
  };
  const markets = {
    read: async () => market,
    quote: createBlastMarket("https://unused.invalid").quote,
  };
  const amount = side === "buy" ? "0.1" : "1000";
  const { minimum, output } = markets.quote(market, side, amount);
  const order: Order = {
    mode: "live",
    slippageBps: 100,
    coinType: TRADE_MEME_TYPE,
    walletAddress: wallet.address,
    side,
    amount,
    minimum,
    output,
    symbol: market.symbol,
    launchId: id,
    walletId: wallet.walletId,
    id: randomUUID(),
    status: "signing",
    digest: null,
    expiresAtMs: Date.now() + 30_000,
  };
  const input = side === "buy" ? 100_000_000n : 1_000_000_000_000n;
  const buy = previewBuy(launch, 100_000_000n);
  const sell = previewSell(launch, 1_000_000_000_000n, launch.sellBurnBps);
  const common = {
    launch_id: id,
    protocol_meme_fee: 0n,
    creator_meme_fee: 0n,
    protocol_quote_fee: side === "buy" ? buy.quoteFee : sell.quoteFee,
    creator_quote_fee: 0n,
    meme_reserve: 0n,
    real_quote_reserve: 0n,
  };
  const payload =
    side === "buy"
      ? launchpadEventBcs.Bought.serialize({
          ...common,
          quote_in: input,
          meme_out_gross: buy.memeOutGross,
          meme_out_net: buy.memeOutNet,
          quote_refund: 0n,
        })
      : launchpadEventBcs.Sold.serialize({
          ...common,
          meme_in_gross: input,
          pending_burn: sell.pendingBurnDelta,
          quote_out_gross: sell.quoteOutGross,
        });
  const event = {
    sender: wallet.address,
    bcs: payload.toBytes(),
    eventType:
      original +
      "::events::" +
      (side === "buy" ? "Bought" : "Sold") +
      "<" +
      TRADE_MEME_TYPE +
      "," +
      SUI_COIN_TYPE +
      ">",
  };
  const state = {
    event,
    simulatedEvent: { ...event },
    simulateMocked: false,
    duplicate: false,
    badBcs: false,
    owner: wallet.address,
    allowed: true,
    persist: true,
    loseResponse: false,
    pending: false,
    aborted: false,
    chainIdentifier: deployment.chainIdentifier,
    gas: 150_000_000n,
    simulation: true,
    saved: "",
    calls: [] as string[],
    simulated: new Uint8Array(),
    sent: new Uint8Array(),
    signature: "",
  };
  const runtime = runtimeFor(deployment);
  const client = {
    ledgerService: {
      getEpoch: async () => ({
        response: { epoch: { epoch: 123n, referenceGasPrice: 1000n } },
        headers: { "x-sui-chain-id": state.chainIdentifier },
      }),
    },
    core: {
      getChainIdentifier: async () => ({ chainIdentifier: state.chainIdentifier }),
      getObjects: async ({ objectIds }: { objectIds: string[] }) => ({
        objects: objectIds.map((objectId) => {
          const [name, ref] = Object.entries(runtime.sharedObjects).find(
            ([, v]) => v.objectId === objectId,
          )!;
          return {
            ...ref,
            owner: { $kind: "Shared", Shared: { initialSharedVersion: ref.initialSharedVersion } },
            content: fixtureSharedContent(name, objectId),
          };
        }),
      }),
      listCoins: async ({ coinType }: { coinType: string }) => ({
        objects: (coinType === SUI_COIN_TYPE ? [state.gas] : [input / 2n, input / 2n]).map(
          (balance, i) => ({
            objectId: "0x" + (coinType === SUI_COIN_TYPE ? "1" : String(i + 2)).repeat(64),
            digest: object.digest,
            version: "7",
            balance: balance.toString(),
            owner: { AddressOwner: state.owner },
            type: "0x2::coin::Coin<" + coinType + ">",
          }),
        ),
      }),
      simulateTransaction: async ({ transaction }: { transaction: Uint8Array }) => {
        state.simulated = transaction.slice();
        const digest = TransactionDataBuilder.getDigestFromBytes(transaction);
        return {
          Transaction: {
            digest,
            sender: wallet.address,
            effects: { transactionDigest: digest, status: { success: state.simulation } },
            events: [state.simulatedEvent],
          },
          gasPaymentMocked: state.simulateMocked,
        };
      },
      executeTransaction: async ({
        transaction,
        signatures,
      }: {
        transaction: Uint8Array;
        signatures: string[];
      }) => {
        state.calls.push("send");
        state.sent = transaction.slice();
        state.signature = signatures[0];
        if (state.loseResponse) throw new Error("lost");
      },
      waitForTransaction: async ({ digest }: { digest: string }) => {
        state.calls.push("read");
        if (state.pending) throw new Error("timeout");
        const tx = {
          digest,
          sender: wallet.address,
          checkpoint: "42",
          bcs: state.badBcs ? state.sent.slice(1) : state.sent,
          effects: { transactionDigest: digest, status: { success: !state.aborted } },
          events: state.duplicate ? [event, event] : [event],
        };
        return state.aborted ? { FailedTransaction: tx } : { Transaction: tx };
      },
    },
  } as unknown as SuiGrpcClient;
  const sign = key.signTransaction.bind(key);
  key.signTransaction = async (bytes) => {
    state.calls.push("sign");
    return sign(bytes);
  };
  const execute = createExecutionWithClient(client, markets, async () => key);
  const run = (changes: Partial<Order> = {}) =>
    execute(
      wallet,
      { ...order, ...changes },
      async (digest) => {
        if (digest && digest !== state.saved) return false;
        state.calls.push(digest ? "guard-digest" : "guard");
        return state.allowed;
      },
      async (digest) => {
        state.calls.push("persist");
        state.saved = digest;
        return state.persist;
      },
    );
  return { state, key, run, wallet, order, input, market, client, markets };
}

for (const side of ["buy", "sell"] as const) {
  test(
    side + " simulates, signs, saves and submits the same coin-funded transaction exactly once",
    async () => {
      const { state, run, wallet, input, order } = await fixture(side);
      const outcome = await run();
      assert.deepEqual(outcome, {
        status: "confirmed",
        digest: state.saved,
        receipt: {
          checkpoint: "42",
          eventIndex: 0,
          side,
          launchId: id,
          coinType: TRADE_MEME_TYPE,
          address: wallet.address,
          amount: order.amount,
          output: order.output,
        },
      });
      assert.deepEqual(state.calls, [
        "guard",
        "guard",
        "sign",
        "persist",
        "guard-digest",
        "send",
        "read",
      ]);
      assert.deepEqual(state.sent, state.simulated);
      assert.equal(TransactionDataBuilder.getDigestFromBytes(state.sent), state.saved);
      assert.ok(
        await isValidTransactionSignature(state.sent, state.signature, {
          offline: true,
          address: wallet.address,
        }),
      );
      const tx = Transaction.from(state.sent).getData();
      assert.equal(tx.sender, wallet.address);
      assert.equal(tx.gasData.owner, wallet.address);
      assert.equal(tx.gasData.budget, "50000000");
      assert.equal(tx.gasData.payment?.length, 1);
      assert.equal(
        tx.inputs.some((arg) => arg.FundsWithdrawal),
        false,
      );
      const move = tx.commands.find((cmd) => cmd.MoveCall)?.MoveCall;
      assert.equal(move?.function, side);
      const pure = (arg?: { $kind: string }) => {
        assert.ok(arg && "Input" in arg && typeof arg.Input === "number");
        const data = tx.inputs[arg.Input].Pure;
        assert.ok(data);
        return fromBase64(data.bytes);
      };
      const split = tx.commands.find((cmd) => cmd.SplitCoins)?.SplitCoins;
      assert.equal(BigInt(bcs.u64().parse(pure(split?.amounts[0]))), input);
      assert.equal(
        BigInt(bcs.u64().parse(pure(move?.arguments.at(-1)))),
        parseUnits(order.minimum, 9),
      );
      assert.equal(tx.commands.filter((cmd) => cmd.MergeCoins).length, side === "sell" ? 1 : 0);
      const recipient = tx.commands.at(-1)?.TransferObjects?.address;
      assert.equal(bcs.Address.parse(pure(recipient)), wallet.address);
    },
  );
}

test("unclaimed, expired, different-wallet and weakened orders fail before signing", async () => {
  const { run, state } = await fixture();
  for (const change of [
    { status: "open" as const },
    { expiresAtMs: Date.now() },
    { walletId: "other" },
    { mode: "paper" as const },
    { walletAddress: "0x" + "2".repeat(64) },
    { slippageBps: 200 },
    { amount: "1.000000001" },
    { expiresAtMs: Date.now() + 120_000 },
    { coinType: TRADE_MEME_TYPE.replace("toad", "fake") },
    { minimum: "1" },
  ]) {
    assert.equal((await run(change)).status, "failed");
  }
  state.gas--;
  assert.equal((await run()).status, "failed");
  state.gas++;
  state.chainIdentifier = "wrong";
  assert.equal((await run()).status, "failed");
  state.chainIdentifier = deployment.chainIdentifier;
  state.simulation = false;
  assert.equal((await run()).status, "failed");
  assert.deepEqual(state.calls, []);
});

test("mismatched bytes or signature never reach persistence or submission", async () => {
  for (const wrongBytes of [true, false]) {
    const { run, state, key } = await fixture();
    const other = Ed25519Keypair.generate();
    key.signTransaction = (bytes) =>
      wrongBytes ? other.signTransaction(bytes.slice(1)) : other.signTransaction(bytes);
    assert.equal((await run()).status, "failed");
    assert.deepEqual(state.calls, ["guard", "guard"]);
  }
});

test("revoked guard and failed persistence stop submission", async () => {
  const { run, state, key } = await fixture();
  state.allowed = false;
  assert.equal((await run()).status, "failed");
  assert.deepEqual(state.calls, ["guard"]);
  state.allowed = true;
  state.persist = false;
  assert.equal((await run()).status, "failed");
  state.persist = true;
  const sign = key.signTransaction.bind(key);
  key.signTransaction = async (bytes) => {
    state.allowed = false;
    return sign(bytes);
  };
  assert.equal((await run({ id: randomUUID() })).status, "failed");
  assert.ok(!state.calls.includes("send"));
});

test("lost response only reconciles by digest, missing or unrelated evidence stays pending", async () => {
  for (const scenario of ["lost", "timeout", "wrong-sender", "aborted"]) {
    const { run, state } = await fixture();
    state.loseResponse = true;
    state.pending = scenario === "timeout";
    state.aborted = scenario === "aborted";
    if (scenario === "wrong-sender") state.event.sender = "0x1";
    const outcome = await run();
    assert.equal(
      outcome.status,
      scenario === "lost" ? "confirmed" : scenario === "aborted" ? "failed" : "submitted",
    );
    assert.equal(outcome.digest, state.saved);
    assert.equal(state.calls.filter((call) => call === "send").length, 1);
  }
});

test("price drift below the approved minimum and a closed curve both prevent signing", async () => {
  const { run, state, market } = await fixture();
  const launch = market.launch;
  Object.assign(market, { launch: { ...launch, memeReserve: launch.memeReserve / 2n } });
  assert.equal((await run()).status, "failed");
  Object.assign(market, { launch: { ...launch, lifecycle: "Migrated" } });
  assert.equal((await run()).status, "failed");
  assert.deepEqual(state.calls, []);
});

test("expiry during wallet signing prevents submission", async (t) => {
  const { run, state, key, order } = await fixture();
  const sign = key.signTransaction.bind(key);
  key.signTransaction = async (bytes) => {
    const result = await sign(bytes);
    t.mock.method(Date, "now", () => order.expiresAtMs);
    return result;
  };
  assert.equal((await run()).status, "failed");
  assert.deepEqual(state.calls, ["guard", "guard", "sign"]);
});

test("reviewed prices round up to atoms, respect explicit bps and never exceed the pilot cap", () => {
  const buy = { side: "buy" as const, amount: "1", decimals: 6, slippageBps: 33, output: "3.34" };
  assert.equal(reviewedMinimum(buy), "3.328978");
  assert.equal(reviewedMinimum({ ...buy, limitPrice: "0.3" }), "3.333334");
  const sell = {
    ...buy,
    side: "sell" as const,
    output: "0.100000001",
    limitPrice: "0.10000000000000000000000000000000000001",
  };
  assert.equal(reviewedMinimum(sell), "0.100000001");
  assert.throws(() => reviewedMinimum({ ...sell, output: "0.1" }));
  assert.throws(() => reviewedMinimum({ ...sell, amount: "18446744073709.551616" }));
  for (const change of [
    { amount: "1.000000001" },
    { amount: "0" },
    { amount: "1e-4" },
    { amount: "0.0000000001" },
    { output: "18446744073709.551616" },
    { limitPrice: "0" },
    { limitPrice: "0.29" },
    ...[0, 0.5, 1001, NaN].map((slippageBps) => ({ slippageBps })),
  ])
    assert.throws(() => reviewedMinimum({ ...buy, ...change }));
});

test("the saved limit and slippage set the actual Move minimum, independent of the UI quote default", async () => {
  const { order, run, state } = await fixture("sell");
  const required = parseUnits(order.output, 9) - 1n;
  const limitPrice = exactText({ n: required, scale: 12 });
  const terms = { ...order, slippageBps: 37, limitPrice, decimals: 9 };
  const minimum = reviewedMinimum(terms);
  assert.equal(parseUnits(minimum, 9), required);
  assert.equal((await run({ slippageBps: 37, limitPrice, minimum })).status, "confirmed");
  const tx = Transaction.from(state.sent).getData();
  const arg = tx.commands.find((cmd) => cmd.MoveCall)?.MoveCall?.arguments.at(-1);
  assert.ok(arg?.$kind === "Input");
  const bytes = tx.inputs[arg.Input].Pure?.bytes;
  assert.ok(bytes);
  assert.equal(BigInt(bcs.u64().parse(fromBase64(bytes))), required);
});

test("concurrent delivery and replay cannot sign or submit a claimed order twice", async () => {
  const { run, state } = await fixture();
  const results = await Promise.all([run(), run(), run()]);
  assert.equal(results.filter((result) => result.status === "confirmed").length, 1);
  assert.equal((await run()).status, "failed");
  for (const name of ["sign", "persist", "send"])
    assert.equal(state.calls.filter((call) => call === name).length, 1);
});

test("reject unauthorized coins, stale data and simulated fills lacking exact trade evidence", async () => {
  const { run, state, market, wallet, markets, order } = await fixture();
  state.owner = "0x" + "1".repeat(64);
  assert.equal((await run()).status, "failed");
  state.owner = wallet.address;
  const originalQuote = markets.quote;
  markets.quote = (...args) => ({ ...originalQuote(...args), input: "0.01" });
  assert.equal((await run()).status, "failed");
  markets.quote = originalQuote;
  state.simulateMocked = true;
  assert.equal((await run()).status, "failed");
  state.simulateMocked = false;
  const p = launchpadEventBcs.Bought.parse(state.event.bcs);
  for (const change of [
    { launch_id: "0x" + "f".repeat(64) },
    { quote_in: p.quote_in - 1n, quote_refund: 1n },
    { meme_out_net: 1n, meme_out_gross: 1n },
  ]) {
    state.simulatedEvent.bcs = launchpadEventBcs.Bought.serialize({ ...p, ...change }).toBytes();
    assert.equal((await run()).status, "failed");
  }
  state.simulatedEvent.bcs = state.event.bcs;
  Object.assign(market, { asOf: new Date(order.expiresAtMs - 60_000).toISOString() });
  assert.equal((await run()).status, "failed");
  assert.deepEqual(state.calls, []);
});

test("unverified settlement remains pending; a restart only reads the persisted digest", async () => {
  const { run, state, order, client } = await fixture();
  state.pending = true;
  const outcome = await run();
  assert.equal(outcome.status, "submitted");
  const submitted = { ...order, status: "submitted" as const, digest: state.saved, expiresAtMs: 1 };
  state.pending = false;
  state.chainIdentifier = "wrong";
  assert.equal((await reconcileExecution(client, submitted, 9)).status, "submitted");
  state.chainIdentifier = deployment.chainIdentifier;
  state.badBcs = true;
  assert.equal((await reconcileExecution(client, submitted, 9)).status, "submitted");
  state.badBcs = false;
  state.duplicate = true;
  assert.equal((await reconcileExecution(client, submitted, 9)).status, "submitted");
  state.duplicate = false;
  const proof = await reconcileExecution(client, submitted, 9);
  assert.ok(proof.status === "confirmed");
  assert.equal(proof.digest, state.saved);
  assert.equal(proof.receipt.output, order.output);
  await assert.rejects(reconcileExecution(client, order, 9));
  assert.equal(state.calls.filter((call) => call === "send").length, 1);
  assert.equal(state.calls.filter((call) => call === "sign").length, 1);
});
test("a synthetic paper wallet cannot be upgraded by relabeling the approval live", async () => {
  const { client, markets, order, wallet, state } = await fixture();
  const walletId = "ai-" + randomUUID();
  const execute = createExecutionWithClient(client, markets, async () => assert.fail());
  const outcome = await execute(
    { ...wallet, walletId },
    { ...order, walletId },
    async () => true,
    async () => true,
  );
  assert.deepEqual(outcome, { status: "failed", digest: null, reason: "Order unavailable." });
  assert.deepEqual(state.calls, []);
});
