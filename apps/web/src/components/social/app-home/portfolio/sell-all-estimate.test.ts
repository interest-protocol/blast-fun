import assert from "node:assert/strict";
import test from "node:test";

import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { estimateSale } from "./sell-all-estimate.ts";
import { sellAllRow, type SellAllCoin } from "./sell-all-model.ts";

/** A million TOAD on its curve, which holds it at `usd`; SUI at $1. */
async function sellToad(sellBurnBps: bigint, usd: number | null) {
  const coin: SellAllCoin = { coinType: TRADE_MEME_TYPE, symbol: "TOAD", name: "Toad", icon: null, presaleId: null, decimals: 9, atoms: "1000000000000000", balance: "1000000000000000", usd, verified: false };
  const curves = { client: createTradeFixtureChain({ sellBurnBps }).client, manifest: NON_PRODUCTION_MANIFEST };
  const kit = { quote: async () => assert.fail("a curve in the payout coin needs no route") };
  const estimate = await estimateSale({ payout: "sui", slippageBps: 100, payoutUsd: 1, kit, asks: "browser", plan: async () => ({ route: "curve", launchId: TRADE_LAUNCH_ID }), curves }, coin, new AbortController().signal);
  assert.equal(estimate.status, "priced");
  return { estimate: estimate as Extract<typeof estimate, { status: "priced" }>, row: sellAllRow(coin, { estimate }) };
}

test("a coin that burns 30% of every sale waits for the trader, though the price hardly moves", async () => {
  // 4,000 SUI against 690 million TOAD.
  const worth = 1_000_000 * 4_000 / 690_000_000;
  const burns = await sellToad(3_000n, worth);
  assert.ok(burns.estimate.impactBps! > 3_000 && burns.estimate.impactBps! < 3_500, `${burns.estimate.impactBps} bps`);
  assert.equal(burns.row.picked, false);
  const plain = await sellToad(0n, worth);
  assert.equal(plain.row.picked, true, `without the burn it loses ${plain.estimate.impactBps} bps`);
});

test("a coin nobody prices waits for the trader, and keeps its curve's own impact for them to read", async () => {
  const { estimate, row } = await sellToad(3_000n, null);
  assert.deepEqual([row.picked, row.note], [false, "Value unknown"]);
  assert.equal(estimate.share, null);
  assert.ok(estimate.impactBps! < 100);
});
