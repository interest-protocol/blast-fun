import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS } from "@blast/core/modules/social/contracts/trades.ts";

import { fixtureCoinType, fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { TradeKit } from "../trade/trade-kit";
import type { SellJob } from "./portfolio/SellRunner";
import { quickSellSwap } from "./quick-swap.ts";

const COIN = fixtureCoinType("KSTL");
const ADDRESS = fixtureWallet().address!;
const sale: SellJob = {
  id: 1,
  key: COIN,
  owner: "owner",
  walletAddress: ADDRESS,
  isCurrentViewer: () => true,
  coin: { coin_type: COIN, symbol: "KSTL", decimals: 9, icon_url: null },
  atoms: 150_000_000_000n,
  amount: "150",
  from: "300000000000",
  slippageBps: SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS,
};

function kitWith(quote: TradeKit["quote"], send: TradeKit["send"]): TradeKit {
  return { signedIn: true, signIn: () => undefined, wallet: async () => fixtureWallet(), quote, send };
}

test("a routed portfolio sale pins the payout coin, wallet and exact sell amount", async () => {
  const kit = kitWith(async (request) => {
    assert.equal(request.out_coin, USDC_COIN_TYPE);
    assert.equal(request.amount_in, sale.atoms.toString());
    return { status: "ok", quote: fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() }) };
  }, async (input) => {
    assert.equal(input.walletAddress, ADDRESS);
    assert.equal(input.coins.out.symbol, "USDC");
    assert.equal(input.coins.out.decimals, 6);
    assert.equal(input.trackPending, true);
    return { status: "traded", title: "Sold KSTL", digest: "fixture" };
  });
  assert.deepEqual(await quickSellSwap(kit, sale, "usdc"), { kind: "ok", sent: false, digest: "fixture" });
});

test("a valid but mismatched quote and a switched wallet are stopped before send", async () => {
  for (const change of ["payout", "amount", "viewer"] as const) {
    let current = true;
    let sent = false;
    const kit = kitWith(async (request) => {
      const quote = fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() });
      if (change === "payout") return { status: "ok", quote: { ...quote, out_coin: SUI_COIN_TYPE } };
      if (change === "amount") return { status: "ok", quote: { ...quote, amount_in: "1" } };
      current = false;
      return { status: "ok", quote };
    }, async () => {
      sent = true;
      return { status: "traded", title: "", digest: null };
    });
    const outcome = await quickSellSwap(kit, { ...sale, isCurrentViewer: () => current }, "usdc");
    assert.equal(outcome.kind, change === "viewer" ? "fallback" : "failed");
    assert.equal(sent, false);
  }
});
