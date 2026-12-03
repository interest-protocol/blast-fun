import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_HASHI_BTC_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { fillLaunchAmounts, initialLaunchState, launchStore, minimumQuoteTarget, switchLaunchQuote, type LaunchState } from "./launch-store";

const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_HASHI_BTC_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]], [CREATE_HASHI_BTC_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** A new draft as the page holds it once the account has no stored draft. */
function fresh(change: Partial<LaunchState> = {}): LaunchState {
  return { ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }), phase: "ready", draftId: "00000000-0000-4000-8000-000000000101", ...change };
}

const amounts = () => {
  const { draft } = launchStore.get();
  return [draft.virtual_quote, draft.graduation_target];
};

test("a new draft fills from one price snapshot without saving, and waits while there is no price", () => {
  launchStore.reset(fresh());
  assert.deepEqual(amounts(), [0, 0], "no amounts before a price");
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, null, null);
  assert.equal(launchStore.get().amountsFor, CREATE_SUI_QUOTE_TYPE, "still waiting");

  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63", null);
  assert.deepEqual(amounts(), [1_694, 4_800]);
  assert.equal(launchStore.get().dirty, false, "viewing the page saves nothing");
  assert.equal(launchStore.get().amountsFor, null);

  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.70", null);
  assert.deepEqual(amounts(), [1_694, 4_800], "a later price does not move them");
});

test("defaults never fill while loading, nor over what the creator typed", () => {
  launchStore.reset(fresh({ phase: "loading" }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63", null);
  assert.deepEqual(amounts(), [0, 0]);

  launchStore.reset(fresh());
  launchStore.edit((draft) => ({ ...draft, graduation_target: 6_000 }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63", null);
  assert.deepEqual(amounts(), [0, 6_000]);
  assert.equal(launchStore.get().amountsFor, null);
});

test("switching coin empties the old coin's amounts and first buy, then fills the new coin's and saves them", () => {
  launchStore.reset(fresh({ version: 2, amountsFor: null, touched: new Set(["graduation_target", "name"]) }));
  launchStore.edit((draft) => ({ ...draft, virtual_quote: 1_694, graduation_target: 4_800, first_buy: 50 }));
  launchStore.set({ dirty: false });

  switchLaunchQuote(CREATE_HASHI_BTC_QUOTE_TYPE, RULES);
  const switched = launchStore.get();
  assert.equal(switched.draft.quote_type, CREATE_HASHI_BTC_QUOTE_TYPE);
  assert.deepEqual([...amounts(), switched.draft.first_buy], [0, 0, 0]);
  assert.deepEqual([...switched.touched], ["name"]);

  fillLaunchAmounts(CREATE_HASHI_BTC_QUOTE_TYPE, "56600", "0.63");
  assert.deepEqual(amounts(), [0.0187, 0.053]);
  assert.equal(launchStore.get().dirty, true, "a stored draft saves the new amounts");
});

test("the raise floor converts at the coin's places", () => {
  assert.equal(minimumQuoteTarget("0.63", "56600", 4), 0.0223);
});
