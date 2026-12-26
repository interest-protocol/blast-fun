import assert from "node:assert/strict";
import test from "node:test";

import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { createActionController, type SignerSource } from "../transaction/controller.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { routedPaidText } from "#web/components/social/coins/pay-route.ts";
import { curveTradeTitle, describeCompletedTrade, readCompletedTrade, routedPaymentOf, withRoutedPayment } from "./completed-trade.ts";
import { curveTradeAdapter } from "./curve-adapter.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

const deployment = defineBlastDeployment(NON_PRODUCTION_MANIFEST);

test("a buy that reaches the graduation target reports the SUI actually paid, net of the refund, once", async () => {
  const fixture = createTradeFixtureChain();
  const signer = fixtureWalletSigner();
  fixture.state.sui[signer.address] = 20_000_000_000_000n;
  const signers: SignerSource = { kinds: ["wallet"], current: () => signer, connect: async () => signer };
  const controller = createActionController({
    adapter: curveTradeAdapter("buy"),
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers,
    input: { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "15000", slippageBps: 100n },
  });
  controller.submit();
  for (let turn = 0; turn < 300 && controller.getState().phase !== "review"; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  const review = controller.getState();
  assert.equal(review.phase, "review", review.phase === "blocked" ? review.block.message : "");
  const facts = review.phase === "review" ? Object.fromEntries(review.review.facts.map((fact) => [fact.key, fact.value])) : {};
  assert.match(facts.refund ?? "", /^[1-9][\d.,]* SUI$/);
  if (review.phase === "review") controller.approve(review.review.id);
  for (let turn = 0; turn < 300 && controller.getState().phase !== "succeeded"; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  const done = controller.getState();
  assert.equal(done.phase, "succeeded");
  const read = await readCompletedTrade(fixture.client, deployment, done.phase === "succeeded" ? done.digest : "");
  assert.equal(read.status, "ok");
  if (read.status !== "ok" || read.trade.kind !== "Bought") return assert.fail("no Bought");
  assert.ok(read.trade.quoteRefund > 0n);
  // `Bought.quote_in` is the SUI kept by the curve, already net of the refund: the review's "You pay", which has every decimal.
  const message = describeCompletedTrade(read.trade, "TOAD", 9);
  assert.equal(facts["quote-in"], "11,111.111111112 SUI");
  assert.match(message, /^Bought [\d,]+ TOAD for 11,111 SUI\.$/);
});

test("a sale reports the coin sold and the SUI received", () => {
  assert.equal(describeCompletedTrade({ kind: "Sold", memeIn: 1_000_000_000_000_000n, quoteOutNet: 5_616_370_951n }, "TOAD", 9), "Sold 1,000,000 TOAD for 5.61 SUI.");
  // Under 1 the amount received still never reads as more than it was: 0.1239 is not 0.124.
  assert.equal(describeCompletedTrade({ kind: "Sold", memeIn: 1_500_000_000n, quoteOutNet: 123_900_000n }, "TOAD", 9), "Sold 1.5 TOAD for 0.123 SUI.");
  assert.equal(describeCompletedTrade({ kind: "Sold", memeIn: 2_000_000n, quoteOutNet: 123_900n }, "FROG", 6, { decimals: 6, symbol: "USDC" }), "Sold 2 FROG for 0.123 USDC.");
});

test("a completed curve trade's toast says what filled", () => {
  const curve = { symbol: "FROG", decimals: 6, quote: { decimals: 9, symbol: "SUI" } };
  assert.equal(curveTradeTitle({ kind: "Bought", quoteIn: 2_500_000_000n, quoteRefund: 0n, memeOutNet: 47_566_000_000n }, curve), "Bought 47,566 FROG for 2.5 SUI");
  assert.equal(curveTradeTitle({ kind: "Bought", quoteIn: 123_900_000n, quoteRefund: 0n, memeOutNet: 987_654n }, curve), "Bought 0.987 FROG for 0.124 SUI");
});

test("a Buy paid from another coin says both sides of the payment; a direct Buy keeps its wording", () => {
  const curve = { symbol: "FROG", decimals: 6, quote: { decimals: 6, symbol: "USDC" } };
  const bought = { kind: "Bought", quoteIn: 50_000_000n, quoteRefund: 0n, memeOutNet: 47_566_000_000n } as const;
  const payment = { coinType: "0x2::sui::SUI", symbol: "SUI", decimals: 9, quoteId: "q", quoteAmount: "50120000", expiresAtMs: 1 };
  const routed = withRoutedPayment(bought, { amount: "25", payment });
  assert.deepEqual(routedPaymentOf({ amount: "25", payment }), { atoms: 25_000_000_000n, decimals: 9, symbol: "SUI", landedAtoms: 50_120_000n });
  const paid = routedPaidText({ atoms: 25_000_000_000n, decimals: 9, symbol: "SUI" }, { atoms: 50_120_000n, decimals: 6, symbol: "USDC" });
  assert.equal(curveTradeTitle(routed, curve), `Bought 47,566 FROG · Paid ${paid}`);
  assert.match(paid, /^25(\.0+)?\u00a0SUI → 50\.12\u00a0USDC$/);
  assert.equal(curveTradeTitle(withRoutedPayment(bought, { amount: "25" }), curve), "Bought 47,566 FROG for 50 USDC");
  assert.equal(curveTradeTitle(withRoutedPayment(bought, undefined), curve), "Bought 47,566 FROG for 50 USDC");
  const sold = { kind: "Sold", memeIn: 1_000_000n, quoteOutNet: 2_000_000n } as const;
  assert.equal(withRoutedPayment(sold, { amount: "25", payment }), sold, "a sale is never routed");
});
