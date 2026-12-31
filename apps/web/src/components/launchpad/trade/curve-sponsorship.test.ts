import assert from "node:assert/strict";
import test from "node:test";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { fixturePrivySigner, fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { RESERVATION, SPONSOR, sponsorCurveTrade, sponsoredBytes } from "../../../../test/fixtures/launchpad/trade/sponsor.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { curveTradeAdapter, type CurveTradeInput } from "./curve-adapter.ts";
import { CurveSponsorshipUnavailable } from "./curve-payment-client.ts";
import { runFreshPreflight } from "../transaction/preflight.ts";
import { signAndSubmitOnce } from "../transaction/execution.ts";

const OWNER = normalizeSuiAddress("0x456");

for (const direction of ["buy", "sell"] as const) {
  test(`embedded ${direction} uses sponsor gas, reuses its review reservation, signs once and submits through the sponsor`, async (t) => {
    const fixture = createTradeFixtureChain({ quoteType: CREATE_TEST_SUI_QUOTE_TYPE });
    const baseSigner = fixturePrivySigner();
    const signer = { ...baseSigner, accessToken: async () => "fixture-access-token" };
    fixture.state.meme[signer.address] = 5_000_000_000_000_000n;
    const input: CurveTradeInput = { launchId: TRADE_LAUNCH_ID, direction, amount: direction === "buy" ? "5" : "1000000", slippageBps: 100n };
    let reservations = 0;
    let executionBytes: Uint8Array | null = null;
    let altered = false;
    let unavailable = false;
    const adapter = curveTradeAdapter(direction, undefined, async (_signer, request) => {
      reservations++;
      if (unavailable) throw new Error("Sponsor unavailable");
      const { bytes, ...build } = await sponsorCurveTrade(fixture, signer.address, CREATE_TEST_SUI_QUOTE_TYPE, request);
      executionBytes = altered ? sponsoredBytes(fromBase64(build.transaction_kind_bytes), OWNER) : bytes;
      return { ...build, transaction_bytes: toBase64(executionBytes) };
    });
    const run = (signing = signer) => runFreshPreflight({ chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }, signer: signing, adapter, input, reviewId: "sponsor" });
    const first = await run();
    assert.equal(first.outcome.status, "ready", JSON.stringify(first.outcome));
    if (first.outcome.status !== "ready") return;
    assert.equal(first.outcome.review.sponsorReservationId, RESERVATION);
    const data = Transaction.from(first.outcome.review.transactionBytes).getData();
    assert.equal(data.gasData.owner, SPONSOR);
    assert.ok(data.commands.every(command => !command.SplitCoins || command.SplitCoins.coin.$kind !== "GasCoin"), "payment must come from the user's assets, never sponsor gas");
    const second = await run();
    assert.equal(second.outcome.status, "ready");
    assert.equal(reservations, 1, "approval must not reserve a second sponsorship");
    // Astra, 2026-12-31: the same Buy again used the reservation it was sent with, and its "busy" cleared the first one's record.
    adapter.sending?.();
    await run();
    assert.equal(reservations, 2, "one that was sent is never sent with again");
    let sends = 0;
    t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
      sends++;
      assert.equal(String(url), `/api/presale/sponsor/${RESERVATION}/execute`);
      const signature = JSON.parse(String(init?.body)).user_signature;
      assert.ok(executionBytes);
      await fixture.client.core.executeTransaction({ transaction: executionBytes, signatures: [signature] });
      return Response.json({ digest: TransactionDataBuilder.getDigestFromBytes(executionBytes), effects: { status: "success" } });
    });
    const sent = await signAndSubmitOnce({ client: fixture.client, signer, review: first.outcome.review });
    assert.equal(sent.status, "submitted");
    assert.equal(sends, 1);
    assert.equal(fixture.calls.execute, 1);

    // A changed minimum needs a fresh reservation, whose bytes still must match.
    altered = true;
    const changed = { ...input, slippageBps: 200n };
    const rejected = await runFreshPreflight({ chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }, signer, adapter, input: changed, reviewId: "changed" });
    assert.equal(rejected.outcome.status, "blocked");
    unavailable = true;
    const refused = await runFreshPreflight({ chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }, signer, adapter, input: { ...input, slippageBps: 300n }, reviewId: "refused" });
    assert.equal(refused.outcome.status, "blocked");
    assert.equal(sends, 1, "no fallback submission when sponsorship is refused");
  });
}

test("when sponsorship is unavailable an outside wallet pays its own gas once its trader agrees, and an embedded wallet is refused", async () => {
  const fixture = createTradeFixtureChain({ quoteType: CREATE_TEST_SUI_QUOTE_TYPE });
  const input: CurveTradeInput = { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "5", slippageBps: 100n };
  const adapter = curveTradeAdapter("buy", undefined, async () => { throw new CurveSponsorshipUnavailable(); });
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };

  const wallet = { ...fixtureWalletSigner(), sponsored: true };
  const asked = await runFreshPreflight({ chain, signer: wallet, adapter, input, reviewId: "wallet-asked" });
  if (asked.outcome.status !== "blocked") return assert.fail("the form said Blast pays, so nothing is signed before the trader agrees");
  assert.equal(asked.outcome.block.code, "wallet-pays-fee");
  assert.match(asked.outcome.block.message, /Blast can’t pay the network fee right now\. Nothing was sent\. Press again to pay up to 0\.\d+\u00a0SUI\./);
  const max = asked.outcome.block.maxFeeMist!;
  const short = await runFreshPreflight({ chain, signer: wallet, adapter, input: { ...input, maxFeeMist: max - 1n }, reviewId: "wallet-agreed-less" });
  assert.equal(short.outcome.status === "blocked" && short.outcome.block.maxFeeMist, max, "a higher fee than the agreed one is asked about again");
  const paid = await runFreshPreflight({ chain, signer: wallet, adapter, input: { ...input, maxFeeMist: max }, reviewId: "wallet-pays" });
  assert.equal(paid.outcome.status, "ready", JSON.stringify(paid.outcome));
  if (paid.outcome.status !== "ready") return;
  assert.equal(paid.outcome.review.sponsorReservationId, undefined);
  const data = Transaction.from(paid.outcome.review.transactionBytes).getData();
  assert.equal(data.gasData.owner, wallet.address);
  assert.equal(BigInt(data.gasData.budget!), max, "the figure shown is the most it can cost");

  const embedded = { ...fixturePrivySigner(), accessToken: async () => "fixture-access-token" };
  const refused = await runFreshPreflight({ chain, signer: embedded, adapter, input: { ...input, maxFeeMist: max }, reviewId: "embedded-refused" });
  assert.equal(refused.outcome.status, "blocked");
});

test("a routed SUI buy can use its wallet gas coin when sponsorship is unavailable", async (t) => {
  const fixture = createTradeFixtureChain({ quoteType: CREATE_TEST_SUI_QUOTE_TYPE });
  const signer = { ...fixtureWalletSigner(), sponsored: true };
  const expiresAtMs = Date.now() + 60_000;
  const input: CurveTradeInput = {
    launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "1", slippageBps: 100n, maxFeeMist: 50_000_000n,
    payment: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, quoteId: "sealed-fixture", quoteAmount: "5000000000", expiresAtMs },
  };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    const deployment = launchpadDeployment(defineBlastDeployment(NON_PRODUCTION_MANIFEST));
    const tx = new LaunchpadTransactions(deployment).buy({
      launch: { objectId: TRADE_LAUNCH_ID, initialSharedVersion: "12" },
      memeType: TRADE_MEME_TYPE, quoteType: CREATE_TEST_SUI_QUOTE_TYPE, recipient: signer.address,
      quoteAmount: 5_000_000_000n, minMemeOut: BigInt(request.min_meme_out), useGasCoin: false,
    });
    tx.setSender(signer.address);
    if (request.wallet_pays_gas === true) {
      const [payment] = tx.splitCoins(tx.gas, [tx.pure.u64(1_000_000_000n)]);
      tx.transferObjects([payment], signer.address);
    }
    return Response.json({
      launch_id: TRADE_LAUNCH_ID, sender: signer.address, quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_amount: "5000000000",
      payment_type: SUI_COIN_TYPE, payment_amount: "1000000000", min_meme_out: request.min_meme_out, expires_at_ms: expiresAtMs,
      transaction_kind_bytes: toBase64(await tx.build({ client: fixture.client, onlyTransactionKind: true })),
    });
  });
  const adapter = curveTradeAdapter("buy", undefined, async () => { throw new CurveSponsorshipUnavailable(); });
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const { outcome } = await runFreshPreflight({ chain, signer, adapter, input, reviewId: "routed-wallet-gas" });
  if (outcome.status !== "ready") assert.fail(JSON.stringify(outcome));
  const data = Transaction.from(outcome.review.transactionBytes).getData();
  assert.equal(data.gasData.owner, signer.address);
  assert.ok(data.commands.some(command => command.SplitCoins?.coin.$kind === "GasCoin"));
});
