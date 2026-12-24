import assert from "node:assert/strict";
import test from "node:test";

import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { previewBuy } from "@interest-protocol/blast-sdk/launchpad";
import { minimumOut } from "@blast/core/lib/bps.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS } from "@blast/core/modules/social/contracts/trades.ts";

import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { readCurve } from "#web/components/launchpad/trade/curve-read.ts";
import { fixtureCoinType, fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { TradeKit } from "../trade/trade-kit";
import type { SellJob } from "./portfolio/SellRunner";
import { heldBuy } from "./portfolio/portfolio-model.ts";
import { quickBuySwap, quickCurvePayment, quickSellSwap } from "./quick-swap.ts";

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
  payout: "usdc",
  amount: "150",
  from: "300000000000",
  slippageBps: SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS,
  show: () => undefined,
  toast: "press",
};

function kitWith(quote: TradeKit["quote"], send: TradeKit["send"]): TradeKit {
  return { signedIn: true, signIn: () => undefined, wallet: async () => fixtureWallet(), quote, send, sellAll: async () => assert.fail("one coin is one sale") };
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
    input.onTurn?.("waiting");
    return { status: "traded", title: "Sold KSTL", digest: "fixture", filled: "1204999" };
  });
  const said: string[] = [];
  const outcome = await quickSellSwap(kit, { ...sale, show: (now) => said.push(now) });
  assert.deepEqual(said, ["waiting"], "the coin hears that its sale waits");
  assert.deepEqual(outcome, { kind: "ok", sent: false, digest: "fixture", received: "1.2 USDC" });
});

test("a one-tap buy tells its coin that it waits", async () => {
  const said: string[] = [];
  const buy = heldBuy({ ...sale.coin, balance: "1", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null }, { route: "swap" }, { amount: "4", pay: "usdc", slippageBps: 100 }, null)!;
  const kit = kitWith(async (request) => ({ status: "ok", quote: fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() }) }), async ({ onTurn }) => {
    onTurn?.("waiting");
    return { status: "traded", title: "Bought KSTL", digest: "fixture" };
  });
  await quickBuySwap(kit, { buy, isCurrentViewer: () => true, walletAddress: ADDRESS, show: (now) => said.push(now) });
  assert.deepEqual(said, ["waiting"]);
});

test("a one-tap sale can be priced again for the same amount, and never takes a price for another trade", async () => {
  let asked = 0;
  const again: (string | null)[] = [];
  const kit = kitWith(async (request) => {
    asked += 1;
    const quote = fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() });
    return { status: "ok", quote: asked === 3 ? { ...quote, amount_in: "1" } : { ...quote, quote_id: `price-${asked}` } };
  }, async ({ requote }) => {
    assert.equal(asked, 1, "one price for one press, unless it runs out");
    again.push((await requote!())?.quote_id ?? null, (await requote!())?.quote_id ?? null);
    return { status: "traded", title: "Sold KSTL", digest: "fixture" };
  });
  await quickSellSwap(kit, sale);
  assert.deepEqual(again, ["price-2", null]);
});

test("a sale priced again keeps the minimum of its press with what is left of its slippage, or says the lower price", async () => {
  for (const [expected, slippages, minimum] of [
    ["1000000", [100, 100], "990000"],
    ["995000", [100, 100, 50], "990025"],
    ["990000", [100, 100], "980100"],
  ] as const) {
    const asked: number[] = [];
    const kit = kitWith(async (request) => {
      asked.push(request.slippage_bps!);
      const amount_out = asked.length === 1 ? "1000000" : expected;
      const quote = fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() });
      return { status: "ok", quote: { ...quote, amount_out, min_out: minimumOut(BigInt(amount_out), BigInt(request.slippage_bps!)).toString() } };
    }, async ({ quote, requote }) => {
      assert.equal(quote.min_out, "990000");
      assert.equal((await requote!())?.min_out, minimum);
      return { status: "traded", title: "Sold KSTL", digest: "fixture" };
    });
    await quickSellSwap(kit, { ...sale, slippageBps: 100 });
    assert.deepEqual(asked, slippages);
  }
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
    const outcome = await quickSellSwap(kit, { ...sale, isCurrentViewer: () => current });
    assert.equal(outcome.kind, change === "viewer" ? "fallback" : "failed");
    assert.equal(sent, false);
  }
});


test("a sale the router finds no pool for says so, and nothing is sent", async () => {
  const kit = kitWith(async (request) => ({
    status: "ok",
    quote: { ...fixtureTradeQuote(request, { signedIn: true, nowMs: Date.now(), wallet: fixtureWallet() }), quote_id: null, unavailable_reason: "no_pool" },
  }), async () => assert.fail("nothing is sent"));
  assert.deepEqual(await quickSellSwap(kit, sale), { kind: "failed", message: "No market for this trade yet. Nothing was sent." });
});

test("a cross-currency quick buy preserves the amount and one end-to-end slippage floor", async () => {
  const nowMs = Date.now();
  const holding = {
    ...sale.coin, balance: "1", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null,
  };
  const buy = heldBuy(holding, { route: "curve", launchId: TRADE_LAUNCH_ID }, { amount: "4", pay: "usdc", slippageBps: 500 }, null)!;
  const fixture = createTradeFixtureChain();
  const read = await readCurve(fixture.client, defineBlastDeployment(NON_PRODUCTION_MANIFEST), TRADE_LAUNCH_ID, nowMs);
  assert.equal(read.status, "ok");
  const { launch } = read.curve;
  let asked = 0;
  const kit = kitWith(async (request) => {
    asked += 1;
    assert.equal(request.in_coin, USDC_COIN_TYPE);
    assert.equal(request.out_coin, SUI_COIN_TYPE);
    assert.equal(request.amount_in, "4000000");
    assert.equal(request.slippage_bps, 250);
    const quote = fixtureTradeQuote(request, { signedIn: true, nowMs, wallet: fixtureWallet() });
    return { status: "ok", quote: { ...quote, quote_id: `price-${asked}`, amount_out: "1000000000", min_out: "975000000", slippage_bps: 250 } };
  }, async () => assert.fail("only the combined curve transaction can be submitted"));

  const routed = await quickCurvePayment(kit, buy, launch);
  assert.equal(routed.payment?.quoteAmount, "975000000");
  assert.equal(routed.payment?.coinType, USDC_COIN_TYPE);
  assert.equal(routed.minimumOut, minimumOut(previewBuy(launch, 1_000_000_000n).memeOutNet, 500n));
  assert.ok(routed.minimumOut > minimumOut(previewBuy(launch, 975_000_000n).memeOutNet, 500n));
  assert.deepEqual([routed.payment.quoteId, (await routed.requote()).quoteId], ["price-1", "price-2"], "a price that ran out in line is asked again for the same amount");
});
