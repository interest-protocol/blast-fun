import assert from "node:assert/strict";
import test from "node:test";

import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import type { SocialTradeQuote, SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { readCurve } from "#web/components/launchpad/trade/curve-read.ts";
import { fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { SUI_FEE_RESERVE_ATOMS } from "../coins/coin-model";
import type { TradeKit } from "../trade/trade-kit";
import { heldBuy } from "./portfolio/portfolio-model.ts";
import { exactInRetry, exactOutAsk, quickBaseRoute, quickCurveExactOut, readQuickWallet, reviewAction } from "./quick-pay-route.ts";
import { quickPayFacts } from "./phone-home-model.ts";
import { quickBuyPress } from "./use-home-controller.ts";

const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const MEME = `0x${"5e".repeat(32)}::meme::MEME`;

/** A wallet with these whole-coin balances: SUI at $2.50, USDC at $1, DEEP at $0.20. */
function wallet(held: Readonly<{ sui?: number; usdc?: number; deep?: number }>): SocialWallet {
  const base = fixtureWallet();
  const row = (coin_type: string, symbol: string, decimals: number, whole: number, price: string) => ({
    coin_type, symbol, name: symbol, decimals, atoms: BigInt(Math.round(whole * 10 ** decimals)).toString(), usd_price: price,
    value_usd: (whole * Number(price)).toFixed(2), icon_url: null, presale: null,
  });
  return { ...base, coins: [
    row(USDC_COIN_TYPE, "USDC", 6, held.usdc ?? 0, "1"),
    row(SUI_COIN_TYPE, "SUI", 9, held.sui ?? 0, "2.5"),
    ...(held.deep ? [row(DEEP, "DEEP", 6, held.deep, "0.2")] : []),
  ] };
}

type Answer = (request: SocialTradeQuoteRequest) => Partial<SocialTradeQuote> | null;

function kitWith(held: SocialWallet | null, answer: Answer, asked: SocialTradeQuoteRequest[] = []): TradeKit {
  return {
    signedIn: true,
    signIn: () => undefined,
    wallet: async () => held,
    quote: async (request) => {
      asked.push(request);
      const custom = answer(request);
      if (custom === null) return { status: "error" };
      const base = fixtureTradeQuote({ ...request, amount_in: request.amount_in ?? "1" }, { signedIn: false, nowMs: Date.now() });
      return { status: "ok", quote: { ...base, quote_id: "q1.fixture", expires_at_ms: Date.now() + 20_000, offer_refused: null, unavailable_reason: null, price_impact_bps: 40, slippage_bps: request.slippage_bps ?? 50, ...custom } };
    },
    send: async () => assert.fail("routing decides only; it never sends"),
  };
}

function buyOf(route: "curve" | "swap", pay: "sui" | "usdc", amount: string) {
  const coin = { coin_type: MEME, symbol: "MEME", decimals: 9, icon_url: null, balance: "0", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  const plan = route === "curve" ? { route, launchId: TRADE_LAUNCH_ID } as const : { route } as const;
  // The pill saw an empty Quick Buy coin, so the tap routes.
  return heldBuy(coin, plan, { amount, pay, slippageBps: 200 }, { sui: "0", usdc: "0" })!;
}

async function fixtureLaunch() {
  const read = await readCurve(createTradeFixtureChain().client, defineBlastDeployment(NON_PRODUCTION_MANIFEST), TRADE_LAUNCH_ID, Date.now());
  assert.equal(read.status, "ok");
  return read.curve.launch;
}

test("the exact-out ask covers slippage plus a 10 bps pad and one atom; a near miss retries from its own fill", () => {
  // 4 SUI at 1%: 4.040404041 SUI, then +0.1% and one atom.
  assert.equal(exactOutAsk(4_000_000_000n, 100), 4_044_444_447n);
  assert.equal(exactInRetry(1_000n, 1_010n, 1_000n), 1_011n);
  assert.equal(exactInRetry(999n, 1_000n, 997n), 1_004n);
});

test("only curve and pool buys route, and only when the Quick Buy coin is known to be short", () => {
  assert.deepEqual(quickPayFacts("curve", { amount: "5", pay: "sui" }, "1000000000"), { enough: false, routes: true });
  assert.deepEqual(quickPayFacts("swap", { amount: "5", pay: "usdc" }, "1"), { enough: false, routes: true });
  assert.deepEqual(quickPayFacts("join", { amount: "5", pay: "sui" }, "0"), { enough: false });
  assert.deepEqual(quickPayFacts("curve", { amount: "5", pay: "sui" }, undefined), { enough: true });
  assert.deepEqual(quickPayFacts("curve", { amount: "5", pay: "sui" }, "5000000000"), { enough: true });
  assert.deepEqual(quickPayFacts("curve", { amount: "0", pay: "sui" }, "0"), { enough: true });
});

test("a routed tap still passes every wallet gate; a short one with nothing to route says so", () => {
  const base = { signedIn: true, busy: false, enough: false, join: false, walletPending: false, wallet: true, reconnected: false };
  assert.equal(quickBuyPress({ ...base, routes: true }), "buy");
  assert.equal(quickBuyPress({ ...base, routes: true, walletPending: true }), "walletPending");
  assert.equal(quickBuyPress({ ...base, routes: true, wallet: false }), "reconnect");
  assert.equal(quickBuyPress({ ...base, routes: true, busy: true }), "wait");
  assert.equal(quickBuyPress(base), "short");
});

test("an exact-out curve buy pays from USDC, landing the whole Quick Buy amount in the curve's SUI", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const asked: SocialTradeQuoteRequest[] = [];
  const kit = kitWith(wallet({ sui: 0.5, usdc: 100 }), (request) => ({ amount_in: "10200000", amount_out: request.amount_out!, min_out: "4000000001" }), asked);
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const routed = await quickCurveExactOut(kit, buy, read, launch);
  assert.ok("ok" in routed, "failed" in routed ? routed.failed : "");
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.in_coin, USDC_COIN_TYPE);
  assert.equal(asked[0]!.out_coin, SUI_COIN_TYPE);
  assert.equal(asked[0]!.amount_out, exactOutAsk(4_000_000_000n, 100).toString());
  assert.equal(asked[0]!.slippage_bps, 100);
  assert.equal(routed.ok.amount, "10.2");
  assert.equal(routed.ok.payment?.quoteAmount, "4000000001");
  assert.equal(routed.ok.payment?.coinType, USDC_COIN_TYPE);
  assert.equal(routed.ok.paid, "10.2\u00a0USDC → 4.000000001\u00a0SUI");
});

test("a near miss retries the same coin once, exact-in, within the two-quote budget", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const asked: SocialTradeQuoteRequest[] = [];
  const kit = kitWith(wallet({ usdc: 100 }), (request) => request.amount_out
    ? { amount_in: "10000000", amount_out: request.amount_out, min_out: "3999999999" }
    : { amount_in: request.amount_in!, amount_out: "4080000000", min_out: "4020000000" }, asked);
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const routed = await quickCurveExactOut(kit, buy, read, launch);
  assert.ok("ok" in routed);
  assert.equal(asked.length, 2);
  assert.equal(asked[1]!.in_coin, USDC_COIN_TYPE);
  assert.equal(asked[1]!.amount_in, exactInRetry(10_000_000n, exactOutAsk(4_000_000_000n, 100), BigInt(asked[0]!.amount_out!)).toString());
});

test("a swap over the 3% cap, or with an unknown impact, falls through to the next coin with its figures", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const asked: SocialTradeQuoteRequest[] = [];
  const kit = kitWith(wallet({ usdc: 100, deep: 1_000 }), (request) => request.in_coin === USDC_COIN_TYPE
    ? { amount_in: "10000000", amount_out: request.amount_out!, min_out: "4000000000", price_impact_bps: 420 }
    : { amount_in: "52000000", amount_out: request.amount_out!, min_out: "4000000000", price_impact_bps: null }, asked);
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const routed = await quickCurveExactOut(kit, buy, read, launch);
  assert.deepEqual(asked.map(({ in_coin }) => in_coin), [USDC_COIN_TYPE, DEEP]);
  assert.deepEqual(routed, { failed: "Paying with DEEP has an unknown price impact. Nothing was sent." });
});

test("a quote that needs more than the coin can spend is refused", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const kit = kitWith(wallet({ usdc: 10.5 }), (request) => ({ amount_in: "10600000", amount_out: request.amount_out!, min_out: "4000000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  assert.deepEqual(await quickCurveExactOut(kit, buy, read, launch), { failed: "USDC can spend 10.5\u00a0USDC; this buy needs 10.6\u00a0USDC. Nothing was sent." });
});

test("SUI that covers only by eating its gas reserve is not offered", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "usdc", "10");
  const kit = kitWith(wallet({ sui: 4.05 }), (request) => ({ amount_in: "4040000000", amount_out: request.amount_out!, min_out: "10000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  // 4.05 SUI ranks ($10.125 ≥ $10 grown by 1%) only before the reserve: it is not a candidate at all.
  const result = await quickCurveExactOut(kit, buy, read, launch);
  assert.ok("failed" in result);
  assert.match(result.failed, /^No single coin covers 10\u00a0USDC/);
});

test("a route that lands more than 1% over the Quick Buy amount is refused with its figures", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const kit = kitWith(wallet({ usdc: 100 }), () => ({ amount_in: "15000000", amount_out: "6000000000", min_out: "5900000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  assert.deepEqual(await quickCurveExactOut(kit, buy, read, launch), { failed: "The swap would land 5.9\u00a0SUI for a 4 SUI buy. Nothing was sent." });
});

test("a quote refused for balance says what the coin can spend; an unoffered quote finds no swap", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "sui", "4");
  const refused = kitWith(wallet({ usdc: 100 }), (request) => ({ amount_in: "10200000", amount_out: request.amount_out!, min_out: "4000000000", offer_refused: "insufficient_balance", quote_id: null }));
  const read = await readQuickWallet(refused, buy);
  assert.ok(!("failed" in read));
  assert.deepEqual(await quickCurveExactOut(refused, buy, read, launch), { failed: "USDC can spend 100\u00a0USDC; this buy needs 10.2\u00a0USDC. Nothing was sent." });
  const unoffered = kitWith(wallet({ usdc: 100 }), (request) => ({ amount_in: "10200000", amount_out: request.amount_out!, min_out: "4000000000", quote_id: null }));
  assert.deepEqual(await quickCurveExactOut(unoffered, buy, read, launch), { failed: "Couldn’t find a swap for this buy. Nothing was sent." });
});

test("a curve review never carries an amount in the paying coin", async () => {
  const buy = buyOf("curve", "sui", "4");
  const kit = kitWith(wallet({ usdc: 2, deep: 500 }), () => ({ amount_in: "10000000", amount_out: "4000000000", min_out: "4000000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const plan = await quickBaseRoute(kit, buy, read, (coin, atoms) => reviewAction(buy, coin, atoms));
  assert.ok(plan.kind === "review");
  assert.equal(plan.action.payKey, DEEP);
  assert.equal(plan.action.amount, undefined);
  assert.ok(plan.action.coin.launch_id);
});

test("a sizing answer whose output strays from the Quick Buy amount is not used as a price", async () => {
  const buy = buyOf("swap", "sui", "4");
  const kit = kitWith(wallet({ usdc: 50 }), () => ({ amount_in: "5000000", amount_out: "2000000000", min_out: "1900000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const plan = await quickBaseRoute(kit, buy, read, () => assert.fail("nothing to review"));
  assert.equal(plan.kind, "failed");
});

test("no single coin covers it: the refusal says how much was needed and the most one coin gives", async () => {
  const launch = await fixtureLaunch();
  const buy = buyOf("curve", "usdc", "10");
  const kit = kitWith(wallet({ sui: 1, deep: 20 }), () => assert.fail("nothing to quote"));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const most = (1_000_000_000 - Number(SUI_FEE_RESERVE_ATOMS)) / 1e9 * 2.5;
  assert.ok(most < 4);
  assert.deepEqual(await quickCurveExactOut(kit, buy, read, launch), { failed: "No single coin covers 10\u00a0USDC ($10.00). Most: $4.00 in DEEP. Nothing was sent." });
});

test("a pool buy short of SUI pays the router's USDC price for the Quick Buy amount", async () => {
  const buy = buyOf("swap", "sui", "4");
  const asked: SocialTradeQuoteRequest[] = [];
  const kit = kitWith(wallet({ sui: 0.1, usdc: 50 }), () => ({ amount_in: "10050000", amount_out: "4000000000", min_out: "3960000000" }), asked);
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const plan = await quickBaseRoute(kit, buy, read, () => assert.fail("USDC covers"));
  assert.equal(plan.kind, "base");
  assert.ok(plan.kind === "base");
  assert.equal(plan.coin.symbol, "USDC");
  assert.equal(plan.atoms, 10_050_000n);
  assert.deepEqual({ in: asked[0]!.in_coin, out: asked[0]!.out_coin, side: asked[0]!.side, out_amount: asked[0]!.amount_out }, { in: USDC_COIN_TYPE, out: SUI_COIN_TYPE, side: "buy", out_amount: "4000000000" });
});

test("a pool buy only a long-tail coin covers opens the trade sheet on that coin", async () => {
  const buy = buyOf("swap", "sui", "4");
  const kit = kitWith(wallet({ usdc: 2, deep: 500 }), () => ({ amount_in: "10000000", amount_out: "4000000000", min_out: "3960000000" }));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  const plan = await quickBaseRoute(kit, buy, read, (coin, atoms) => ({ ...buy.action, payKey: coin.key, amount: atoms.toString() }));
  assert.equal(plan.kind, "review");
  assert.ok(plan.kind === "review");
  assert.equal(plan.action.payKey, DEEP);
  assert.equal(plan.message, "Not enough SUI or USDC for 4 SUI. Review the buy with DEEP.");
});

test("the Quick Buy coin that covers after a fresh read pays directly; an unread wallet sends nothing", async () => {
  const buy = buyOf("swap", "sui", "4");
  const kit = kitWith(wallet({ sui: 10 }), () => assert.fail("direct needs no quote"));
  const read = await readQuickWallet(kit, buy);
  assert.ok(!("failed" in read));
  assert.deepEqual(await quickBaseRoute(kit, buy, read, () => assert.fail("direct")), { kind: "direct" });
  assert.deepEqual(await readQuickWallet(kitWith(null, () => null), buy), { failed: "Couldn’t read your wallet. Nothing was sent." });
});
