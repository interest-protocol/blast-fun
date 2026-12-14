import assert from "node:assert/strict";
import test from "node:test";

import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";
import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";

import { runFreshPreflight } from "#web/components/launchpad/transaction/preflight.ts";
import { createFixtureChain, fixtureBuyAdapter, fixtureWalletSigner, FIXTURE_LAUNCH_ID, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { controlsPoolFees, editHolderShare, isCurrentFeeAction, reconcileFeeSplit, sameFeeSplit, signFeeUpdate, splitShare, type FeeSplit } from "./pool-fee-split.ts";

const launchSplit: FeeSplit = {
  routes: [
    { destination: { kind: "Owner" }, bps: 5000n },
    { destination: { kind: "HolderRewards" }, bps: 5000n },
  ],
};

test("a zero holder share sends all of the post-protocol fees to the creator", () => {
  const next = editHolderShare(launchSplit, "0");
  assert.deepEqual(next, { routes: [{ destination: { kind: "Owner" }, bps: 10_000n }] });
  assert.equal(splitShare(next!, "HolderRewards"), 0n);
  assert.deepEqual(editHolderShare(next!, "50"), launchSplit);
});

test("fee changes preserve custom routes and accept exact decimals within the editable share", () => {
  const autoLp = { destination: { kind: "AutoLp" as const }, bps: 1200n };
  const burn = { destination: { kind: "Burn" as const }, bps: 1300n };
  const current: FeeSplit = {
    routes: [autoLp, { destination: { kind: "Owner" }, bps: 6000n }, burn, { destination: { kind: "HolderRewards" }, bps: 1500n }],
  };
  const next = editHolderShare(current, "21.34");
  assert.ok(next);
  assert.deepEqual(next.routes, [autoLp, { destination: { kind: "Owner" }, bps: 5366n }, burn, { destination: { kind: "HolderRewards" }, bps: 2134n }]);
  assert.equal(sameFeeSplit(current, next), false);
  assert.equal(sameFeeSplit(current, editHolderShare(current, "15.00")!), true);
  assert.equal(editHolderShare(current, "75.01"), null);
  assert.equal(editHolderShare(current, "0.001"), null);
  assert.equal(editHolderShare(current, "-1"), null);
  assert.equal(editHolderShare(current, ""), null);
});

test("pool fee controls require the current cap owner even for a ready split", () => {
  const owner = "0x" + "2".padStart(64, "0");
  assert.equal(controlsPoolFees(owner, "0x2"), true);
  assert.equal(controlsPoolFees(owner, "0x3"), false);
  assert.equal(controlsPoolFees(owner, null), false);
  assert.equal(controlsPoolFees(null, "0x2"), false);
  assert.equal(controlsPoolFees(undefined, undefined), false);
});

test("approval is stale once the split or scheduled proposal changes", () => {
  const next = editHolderShare(launchSplit, "0")!;
  const pending = { value: next, ready_at_ms: 100n, delay_ms: 50n };
  const unscheduled = { feeSplit: launchSplit, pendingFeeSplit: null };
  const scheduled = { ...unscheduled, pendingFeeSplit: pending };
  assert.equal(isCurrentFeeAction(unscheduled, { kind: "schedule", current: launchSplit, next }), true);
  assert.equal(isCurrentFeeAction(scheduled, { kind: "schedule", current: launchSplit, next }), false);
  assert.equal(isCurrentFeeAction({ ...unscheduled, feeSplit: next }, { kind: "schedule", current: launchSplit, next }), false);
  for (const kind of ["apply", "cancel"] as const) {
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending }), true);
    assert.equal(isCurrentFeeAction(unscheduled, { kind, pending }), false);
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending: { ...pending, ready_at_ms: 101n } }), false);
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending: { ...pending, value: launchSplit } }), false);
  }
});

test("an unconfirmed fee update unlocks only after its signed epoch and a fresh not-found result", async () => {
  const receipt = { kind: "schedule", digest: "11111111111111111111111111111111", maxEpoch: "70" } as const;
  const launch = "0xb49cfb587261fcee17b9d3832056fd660adbdf856adda860c0b16ff10248a780";
  const deployment = BLAST_DEPLOYMENTS.mainnet;
  assert.ok(deployment);
  let epoch = "70";
  let lookups = 0;
  let lookupError: Error = new TransactionError("notFound", receipt.digest);
  const client = {
    core: {
      async waitForTransaction() { throw new Error("Not confirmed"); },
      async getCurrentSystemState() { return { systemState: { epoch } }; },
      async getTransaction() { lookups++; throw lookupError; },
    },
  } as unknown as ClientWithCoreApi;
  const reconcile = () => reconcileFeeSplit(client, deployment, launch, receipt);
  assert.equal((await reconcile()).status, "pending");
  assert.equal(lookups, 0);
  epoch = "71";
  lookupError = new Error("Node unavailable");
  assert.equal((await reconcile()).status, "pending");
  lookupError = new TransactionError("notFound", receipt.digest);
  assert.equal((await reconcile()).status, "expired");
  assert.equal(lookups, 2);
});

test("an active wallet switch or failed session read during approval records no fee receipt and submits nothing", async () => {
  for (const change of ["address", "signer", "offline"]) {
    const fixture = createFixtureChain();
    let approved = false;
    const signer = fixtureWalletSigner({ onRequest: () => { approved = true; } });
    const { outcome } = await runFreshPreflight({
      chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
      signer, adapter: fixtureBuyAdapter, input: { launchId: FIXTURE_LAUNCH_ID, amount: "12.5" }, reviewId: "fee",
    });
    assert.ok(outcome.status === "ready");
    let recorded = false;
    let authorityChecked = false;
    let checked = false;
    const result = await signFeeUpdate({
      client: fixture.client, signer, review: outcome.review, canSubmit: () => true,
      async recheckAuthority() { authorityChecked = approved; },
      async readActive() {
        checked = authorityChecked;
        if (change === "offline") throw new Error("offline");
        return { signer: change === "signer" ? null : signer.kind, address: change === "address" ? "0x1234" : signer.address };
      },
      onSigned() { recorded = true; },
    });
    assert.equal(checked, true);
    assert.equal(result.status, "signature-failed");
    assert.equal(recorded, false);
    assert.equal(fixture.calls.execute, 0);
  }
});
