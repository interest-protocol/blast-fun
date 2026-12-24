import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import type { LaunchPayPlan } from "./launch-pay-plan.ts";
import { cardRefusal, confirmedLaunch, launchRoutes, needsReview, pressedDrift, pressedFor, reviewedRouteOf } from "./launch-payment.ts";
import { DRAFT_UNLOCKED, initialLaunchState, launchStore, type LaunchState } from "./launch-store.ts";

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

const SELF = `0x${"c".repeat(64)}`;
const DRAFT_ID = "00000000-0000-4000-8000-000000000201";
const costs = (buy: bigint) => ({ buy }) as unknown as Parameters<typeof reviewedRouteOf>[2];
const ready: LaunchState = { ...base, draftId: DRAFT_ID, selfAddress: SELF };
const pinned = (plan: LaunchPayPlan, state: LaunchState = ready, buy = 50_000_000n): LaunchState =>
  ({ ...state, pressedRoute: pressedFor(state, plan, costs(buy)) });

test("a resume is held to the plan its press used, not to newer card quotes, while it fits", () => {
  const pressed = plan(19_000_000_000n);
  const card = plan(25_000_000_000n);
  assert.equal(reviewedRouteOf(pinned(pressed), card, costs(50_000_000n)), pressed);
  assert.equal(reviewedRouteOf(ready, card, costs(50_000_000n)), card);
  assert.equal(reviewedRouteOf(ready, { ...card, routes: [] }, costs(50_000_000n)), null, "an all-direct plan swaps nothing");
  assert.equal(reviewedRouteOf(ready, null, costs(50_000_000n)), null);
  // Over 3% dearer than the press while the launch is paused: review again.
  const paused = { ...pinned(pressed), publishing: true, publishError: "Launching was cancelled in your wallet." };
  assert.equal(pressedDrift(paused, plan(19_600_000_000n), costs(50_000_000n)), true);
  assert.equal(pressedDrift(paused, plan(19_500_000_000n), costs(50_000_000n)), false);
  assert.equal(pressedDrift({ ...paused, publishing: false }, plan(25_000_000_000n), costs(50_000_000n)), false);
  // A press on its way decides with its own quotes: a card answer landing meanwhile never flags it.
  assert.equal(pressedDrift({ ...paused, sheetOpen: true, publishError: null }, plan(25_000_000_000n), costs(50_000_000n)), false);
});

test("a paused launch goes back to the review before another wallet signs it, or it is paid another way", () => {
  const swap = { routed: plan(19_000_000_000n), costs: costs(50_000_000n), finish: false };
  const direct = { ...swap, routed: null };
  const paused = { ...ready, publishError: "Launching was cancelled in your wallet." };
  const straight = { ...paused, confirmed: confirmedLaunch(paused, direct) };
  assert.equal(needsReview(straight, direct), false);
  assert.equal(needsReview(straight, swap), true, "the coin confirmed was spent elsewhere: a swap was never reviewed");
  const swapped = { ...pinned(swap.routed), confirmed: confirmedLaunch(paused, swap) };
  assert.equal(needsReview(swapped, direct), false, "the press's own plan still pays, whatever the card reads now");
  assert.equal(needsReview({ ...swapped, pressedRoute: undefined }, { ...swap, routed: plan(24_000_000_000n) }), true, "a dearer swap in the same coin was never read");
  // The wallet went and came back, which clears "Review again": the terms themselves are still compared.
  assert.equal(needsReview({ ...straight, draft: { ...straight.draft, recipients: [{ label: "", address: SELF, bps: 100 }] } }, direct), true, "another tab changed a wallet");
  const quantum = { worker: SELF, fee_mist: "2000000000" };
  const stored = { draft_id: DRAFT_ID, version: 1, draft: straight.draft, post_quantum: quantum } as unknown as NonNullable<LaunchState["stored"]>;
  assert.equal(needsReview({ ...straight, publishing: true, stored }, direct), true, "another tab started a post-quantum launch at the same price");
  for (const publishing of [false, true]) {
    const other = { ...straight, publishing, selfAddress: `0x${"d".repeat(64)}` };
    assert.equal(needsReview(other, direct), true, "another wallet would sign");
    assert.equal(needsReview(other, { ...direct, finish: true }), false, "saving a launch that landed signs nothing");
  }
});

test("a pin pressed for another draft, wallet, coin, fee or first buy is ignored", () => {
  const pressed = plan(19_000_000_000n);
  const card = plan(25_000_000_000n);
  const state = pinned(pressed);
  const now = costs(50_000_000n);
  assert.equal(reviewedRouteOf({ ...state, draftId: "00000000-0000-4000-8000-000000000202" }, card, now), card);
  assert.equal(reviewedRouteOf({ ...state, selfAddress: `0x${"d".repeat(64)}` }, card, now), card);
  assert.equal(reviewedRouteOf({ ...state, draft: { ...state.draft, quote_type: state.draft.quote_type === USDC_COIN_TYPE ? CREATE_SUI_QUOTE_TYPE : USDC_COIN_TYPE } }, card, now), card);
  assert.equal(reviewedRouteOf({ ...state, rules: { ...rules, creation_fee: "2000000000" } }, card, now), card);
  assert.equal(reviewedRouteOf(state, card, costs(80_000_000n)), card, "a raised first buy is reviewed afresh, never “you reviewed” the old one");
  // A drift is only ever measured against a pin that fits.
  const paused = { ...state, publishing: true, publishError: "Launching was cancelled in your wallet." };
  assert.equal(pressedDrift(paused, plan(25_000_000_000n), costs(80_000_000n)), false);
});

test("an unlock, or another draft or wallet, clears the pin; a failed press's read-back keeps it", () => {
  const pressed = plan(19_000_000_000n);
  const pin = pinned(pressed).pressedRoute;
  const start = () => launchStore.reset({ ...ready, pressedRoute: pin, reviewAgain: true, publishError: "Launching was cancelled in your wallet." });

  start();
  launchStore.set({ draftEpoch: launchStore.get().draftEpoch + 1, publishError: "x" });
  assert.equal(launchStore.get().pressedRoute, pin, "the read-back after a failure bumps draftEpoch and keeps the press");
  assert.equal(launchStore.get().reviewAgain, true);

  start();
  launchStore.set(DRAFT_UNLOCKED);
  assert.equal(launchStore.get().pressedRoute, undefined);
  assert.equal(launchStore.get().reviewAgain, false);
  assert.equal(launchStore.get().sheetOpen, false);

  start();
  launchStore.set({ draftId: "00000000-0000-4000-8000-000000000202" });
  assert.equal(launchStore.get().pressedRoute, undefined);
  assert.equal(launchStore.get().reviewAgain, false);

  start();
  launchStore.set({ selfAddress: `0x${"d".repeat(64)}` });
  assert.equal(launchStore.get().pressedRoute, undefined);

  start();
  launchStore.set({ reviewing: true });
  assert.equal(launchStore.get().pressedRoute, undefined, "a new review shows today's figures, and its Confirm is held to those");
  assert.equal(launchStore.get().reviewAgain, false);
});

test("an X fee recipient chosen after an unlock goes back to “Add X to continue”, pin or not", () => {
  const pressed = plan(19_000_000_000n);
  const toX = { ...pinned(pressed), draft: { ...ready.draft, creator_fee_recipient: "@alice" } };
  assert.equal(launchRoutes(toX), false);
  assert.equal(reviewedRouteOf(toX, plan(25_000_000_000n), costs(50_000_000n)), null, "no quotes are sent: the server would refuse with wallet_fee_needs_digest");
  assert.equal(pressedDrift({ ...toX, publishing: true, publishError: "x" }, plan(25_000_000_000n), costs(50_000_000n)), false);
});

test("a card refusal carries a code line and never says nothing was sent", () => {
  assert.deepEqual(cardRefusal({ refusal: "No single coin covers $50.00. Nothing was sent. Add 50 USDC to continue.", action: "fund" }),
    { refusal: "No single coin covers $50.00. Add 50 USDC to continue. Code: insufficient_balance.", action: "fund" });
  assert.match(cardRefusal({ refusal: "Couldn’t get a swap quote.", action: "retry" }).refusal, / Code: service_unavailable\.$/);
});
