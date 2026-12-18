import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import type { LaunchPayPlan } from "./launch-pay-plan.ts";
import { cardRefusal, launchRoutes, pressedDrift, reviewedRouteOf } from "./launch-payment.ts";
import { initialLaunchState, type LaunchState } from "./launch-store.ts";

const rules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
  creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, USDC_COIN_TYPE], cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
};
const base: LaunchState = { ...initialLaunchState({ rules, publish: { available: true, reasons: [] } }), walletSigner: "privy" };

const plan = (amountIn: bigint): LaunchPayPlan => ({
  fee: "none", firstBuy: "routed", spentSui: amountIn,
  routes: [{ leg: "first_buy", field: "first_buy_quote_id", pay: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 }, amountIn,
    lands: { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 }, need: 50_000_000n, minOut: 50_000_000n, quoteId: "q1.quote_aaaaaaaaaaaaaa", expiresAtMs: 1 }],
});

test("only a Blast wallet launch with no X fee recipient may pay from another coin", () => {
  assert.equal(launchRoutes(base), true);
  assert.equal(launchRoutes({ ...base, walletSigner: "wallet" }), false);
  assert.equal(launchRoutes({ ...base, walletSigner: null }), false);
  // The server needs an X recipient's launch digest and refuses a swap (`wallet_fee_needs_digest`).
  assert.equal(launchRoutes({ ...base, draft: { ...base.draft, creator_fee_recipient: "@alice" } }), false);
  assert.equal(launchRoutes({ ...base, draft: { ...base.draft, creator_fee_recipient: undefined, creator_x_handle: "alice" } }), false);
  const stored = { draft_id: "d", version: 1, draft: { ...base.draft, creator_fee_recipient: "@alice" } } as unknown as NonNullable<LaunchState["stored"]>;
  assert.equal(launchRoutes({ ...base, stored }), false, "the saved draft's X recipient counts too");
});

test("a resume is held to the plan its press used, not to newer card quotes, until review clears it", () => {
  const pressed = plan(19_000_000_000n);
  const card = plan(25_000_000_000n);
  assert.equal(reviewedRouteOf({ ...base, pressedRoute: pressed }, card), pressed);
  assert.equal(reviewedRouteOf(base, card), card);
  assert.equal(reviewedRouteOf(base, { ...card, routes: [] }), null, "an all-direct plan swaps nothing");
  assert.equal(reviewedRouteOf(base, null), null);
  // Over 3% dearer than the press while the launch is under way: review again.
  assert.equal(pressedDrift({ ...base, publishing: true, pressedRoute: pressed }, plan(19_600_000_000n)), true);
  assert.equal(pressedDrift({ ...base, publishing: true, pressedRoute: pressed }, plan(19_500_000_000n)), false);
  assert.equal(pressedDrift({ ...base, publishing: false, pressedRoute: pressed }, plan(25_000_000_000n)), false);
});

test("a card refusal carries a code line and never says nothing was sent", () => {
  assert.deepEqual(cardRefusal({ refusal: "No single coin covers $50.00. Nothing was sent. Add 50 USDC to continue.", action: "fund" }),
    { refusal: "No single coin covers $50.00. Add 50 USDC to continue. Code: insufficient_balance.", action: "fund" });
  assert.match(cardRefusal({ refusal: "Couldn’t get a swap quote.", action: "retry" }).refusal, / Code: service_unavailable\.$/);
});
