import assert from "node:assert/strict";
import test from "node:test";

import { contribute, funding } from "@blast/core/modules/robinhood/campaign.ts";
import { inspectMarket } from "./monitor.ts";
import { nextStep, type CampaignSnapshot } from "./plan.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { watchMarket } from "./worker.ts";

const USDC = 1_000_000n;
const budget = { minimum: USDC, liquidity: 200n * USDC, serviceFee: 25n * USDC };
const TARGET = funding(budget, 0n).target;
const worker = "0x" + "ab".repeat(32);
const binding = {
  budget, worker, payment: { type: USDC_COIN_TYPE, decimals: 6, symbol: "USDC" },
  quoteToken: "0x0bd7d308f8e1639fab988df18a8011f41eacad73",
  campaignId: "campaign", launchId: "launch", meme: "coin", registryId: "registry",
  packageId: "package", vaultId: "vault", treasury: "treasury", verifier: "verifier",
};
const eth = { chainId: 4663, wrappedNative: "0x0bd7d308f8e1639fab988df18a8011f41eacad73", recipient: "0x" + "ab".repeat(20), minimumWei: 71_000_000_000_000_000n };
const initial: CampaignSnapshot = {
  migrated: true, binding, dispatch: "absent", donated: TARGET, deployment: "absent", nearDelivery: "absent", nttDelivery: "absent",
  lockedPosition: "absent", settlement: "absent", authority: "unknown",
};
const deployed: CampaignSnapshot = { ...initial, deployment: "verified", authority: "sealed" };
const dispatched: CampaignSnapshot = { ...deployed, dispatch: "verified" };
const ethReceived: CampaignSnapshot = { ...dispatched, nearDelivery: "verified" };
const bridged: CampaignSnapshot = { ...ethReceived, nttDelivery: "verified" };
const locked: CampaignSnapshot = { ...bridged, lockedPosition: "verified" };
const live: CampaignSnapshot = { ...locked, settlement: "verified" };

test("campaign is capped and the last sub-dollar remainder can close it", () => {
  assert.equal(TARGET, 225n * USDC);
  const raised = contribute(budget, 0n, TARGET - 1n);
  assert.equal(funding(budget, raised).percent, 99.99);
  assert.equal(contribute(budget, raised, 1n), TARGET);
  for (const [balance, amount] of [[0n, -1n], [0n, USDC - 1n], [raised, 2n], [TARGET, 1n]]) {
    assert.throws(() => contribute(budget, balance, amount), RangeError);
  }
  assert.throws(() => funding(budget, -1n), RangeError);
  assert.throws(() => funding(budget, TARGET + 1n), RangeError);
});

test("reconstruct progress from receipts, never pay a fee before LP lock", () => {
  assert.equal(nextStep({ ...initial, migrated: false }), "wait");
  assert.equal(nextStep({ ...initial, donated: TARGET - 1n }), "wait");
  assert.deepEqual([initial, deployed, dispatched, ethReceived, bridged, locked, live].map(nextStep),
    ["prepare", "dispatch", "bridge-eth", "bridge-meme", "provide-liquidity", "settle", "complete"]);
  assert.equal(nextStep({ ...locked, settlement: "pending" }), "wait");
  assert.equal(nextStep({ ...deployed, dispatch: "pending" }), "wait");
  assert.equal(nextStep({ ...deployed, nearDelivery: "verified" }), "halt");
  assert.equal(nextStep({ ...dispatched, nearDelivery: "pending" }), "wait");
  assert.equal(nextStep({ ...initial, binding: { ...binding, budget: { ...budget, serviceFee: 0n } }, donated: 200n * USDC }), "prepare");
  assert.throws(() => funding({ ...budget, liquidity: 1n << 64n }, 0n));
  assert.equal(nextStep({ ...dispatched, nttDelivery: "verified" }), "halt");
  assert.equal(nextStep({ ...ethReceived, nttDelivery: "pending" }), "wait");
  assert.equal(nextStep({ ...ethReceived, nttDelivery: "conflict" }), "halt");
  assert.equal(nextStep({ ...deployed, lockedPosition: "verified" }), "halt");
  assert.equal(nextStep({ ...live, deployment: "conflict" }), "halt");
  assert.equal(nextStep({ ...live, authority: "mutable" }), "halt");
  assert.equal(nextStep({ ...deployed, authority: "unknown" }), "wait");
});

// Signed public dry run with dummy addresses. Keep the original timestamp and exact quantities.
const fixture = {
  "quote": {
    "amountIn": "100000000",
    "amountInFormatted": "100.0",
    "amountInUsd": "99.960800000000",
    "minAmountIn": "100000000",
    "amountOut": "71864300047001647",
    "amountOutFormatted": "0.071864300047001647",
    "amountOutUsd": "99.608950366148",
    "minAmountOut": "71504978546766638",
    "timeEstimate": 24,
    "refundFee": "20000",
    "withdrawFee": "10000000000000"
  },
  "quoteRequest": {
    "dry": true,
    "depositMode": "SIMPLE",
    "swapType": "EXACT_INPUT",
    "slippageTolerance": 50,
    "originAsset": "nep141:sui-c1b81ecaf27933252d31a963bc5e9458f13c18ce.omft.near",
    "depositType": "ORIGIN_CHAIN",
    "destinationAsset": "nep141:hood.omft.near",
    "amount": "100000000",
    "refundTo": "0xabababababababababababababababababababababababababababababababab",
    "refundType": "ORIGIN_CHAIN",
    "recipient": "0xabababababababababababababababababababab",
    "recipientType": "DESTINATION_CHAIN",
    "deadline": "2026-12-15T16:10:50.276Z",
    "confidentiality": "public",
    "quoteWaitingTimeMs": 5000,
    "insured": false,
    "appFees": []
  },
  "signature": "ed25519:5Z1fXh6Wx2j37yCHEVheX1nRf6TCeHYCFZa5x8YkDcKzahztkcJFZb75jpSUPfA4CyEEX15ZJLu5XWVyNtzhb35h",
  "timestamp": "2026-12-15T15:55:50.566Z",
  "correlationId": "6ed05c9c-8acb-4101-aa0c-3f76dbb3bdab"
};
const start = Date.parse(fixture.quoteRequest.deadline) - 900_000;
const options = { clock: () => start, fetch: async () => Response.json(fixture) };
const watch = { read: async () => ({ ...dispatched, eth }) };
const signal = new AbortController().signal;

test("quote only the ETH half of liquidity and never treat a quote as proof of delivery", async () => {
  const result = await inspectMarket(watch, signal, {
    clock: () => start,
    fetch: async (url, init) => {
      assert.equal(url, "https://1click.chaindefuser.com/v0/quote");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.dry, true);
      assert.equal(body.amount, "100000000");
      assert.equal(body.refundTo, worker);
      assert.equal(body.recipient, eth.recipient);
      return Response.json(fixture);
    },
  });
  assert.equal(result.step, "bridge-eth");
  assert.equal(result.quote?.expectedWei, 71864300047001647n);
  assert.equal(result.quote?.minimumWei, 71504978546766638n);
  assert.equal(result.quote?.memePurchaseAtoms, 100n * USDC);
  assert.equal(result.quote?.usdcAtoms, 100n * USDC);
  assert.equal(nextStep(dispatched), "bridge-eth");
});

test("reject changed quotes, recipients, stale replies and a price below the independent minimum", async () => {
  const wrongAmount = { ...fixture, quote: { ...fixture.quote, amountOut: "99999999999999999" } };
  const incorrect = options;
  for (const raw of [wrongAmount, { ...fixture, signature: "" }, { ...fixture, quote: { ...fixture.quote, depositAddress: "unexpected" } }]) {
    await assert.rejects(inspectMarket(watch, signal, { ...incorrect, fetch: async () => Response.json(raw) }));
  }
  for (const leg of [{ ...eth, minimumWei: 72000000000000000n }, { ...eth, recipient: "0x" + "11".repeat(20) }]) {
    await assert.rejects(inspectMarket({ read: async () => ({ ...dispatched, eth: leg }) }, signal, incorrect));
  }
  let now = start;
  await assert.rejects(inspectMarket(watch, signal, { clock: () => now, fetch: async () => {
    now += 15_000;
    return Response.json(fixture);
  } }), /Stale/);
  await assert.rejects(inspectMarket(watch, signal, { fetch: async () => new Response(" ".repeat(32769)) }), /Oversized/);
});

test("unsupported assets and pending deliveries never request a quote", async () => {
  const noFetch = { fetch: async () => assert.fail("unexpected request") };
  for (const change of [{ quoteToken: "0x1234" }, { payment: { ...binding.payment, type: "other" } }]) {
    const read = async () => ({ ...dispatched, eth, binding: { ...binding, ...change } });
    assert.equal((await inspectMarket({ read }, signal, noFetch)).step, "halt");
  }
  for (const change of [{ chainId: 1 }, { wrappedNative: "0x" + "11".repeat(20) }]) {
    const read = async () => ({ ...dispatched, eth: { ...eth, ...change } });
    assert.equal((await inspectMarket({ read }, signal, noFetch)).step, "halt");
  }
  const read = async () => ({ ...dispatched, eth, nearDelivery: "pending" as const });
  assert.equal((await inspectMarket({ read }, signal, noFetch)).step, "wait");
});

test("settlement ends the worker without another market read", { timeout: 2000 }, async () => {
  let reads = 0;
  await watchMarket({ read: async () => { reads++; return { ...live, eth }; } }, 1000, signal,
    async (result) => assert.equal(result.step, "complete"));
  assert.equal(reads, 1);
});
