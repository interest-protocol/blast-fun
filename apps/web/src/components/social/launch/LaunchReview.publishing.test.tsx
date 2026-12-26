import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchFixture } from "#web/app/dev/ui/screens/launch-form.dev.tsx";
import { initialLaunchState, launchFieldsLocked, type LaunchState } from "./launch-store";

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
  creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE], cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** The page's state for a draft whose coin is already published. */
function publishing(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return {
    ...base, phase: "ready", step: "review", publishing: true, reviewed: true,
    draftId: "00000000-0000-4000-8000-00000000010f", version: 3,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", description: "The smallest seed on Sui.", virtual_quote: 1_694, graduation_target: 4_800, first_buy: 100 },
    ...change,
  };
}

/**
 * A nested enabled fieldset cannot reopen a field inside a disabled one, so
 * what a publishing draft keeps editable has to sit outside the lock, never
 * inside it.
 */
const page = (state: LaunchState) => renderToStaticMarkup(<LaunchFixture state={state} />);

/** The fieldset the first-buy input sits in, as the page renders it. */
function buyFieldset(html: string): string {
  const input = html.indexOf('data-f="first_buy"');
  assert.ok(input > 0, "the form renders the first-buy field");
  const opens = html.slice(0, input).lastIndexOf("<fieldset");
  return html.slice(opens, input);
}

test("a publishing draft's settings are locked wherever the creator is, and the first buy is not", () => {
  // The settings are fixed as soon as launching starts: the coin may already be
  // on chain. The step the creator happens to be on cannot change that, which
  // is what left a half-finished launch with its Launch button disabled.
  for (const step of ["coin", "details", "curve", "review"] as const) {
    assert.equal(launchFieldsLocked(publishing({ step })), true, step);
  }

  // The first buy stays reachable: this is what a creator short of the amount
  // they picked lowers, and an outer disabled fieldset would close it for good.
  assert.doesNotMatch(buyFieldset(page(publishing())), /disabled/);

  // Once the launch exists there is nothing left to change.
  assert.match(buyFieldset(page(publishing({ publishedLaunchId: "0x1" }))), /disabled/);

  // A draft that is not launching is open, as it always was.
  assert.equal(launchFieldsLocked(publishing({ publishing: false, step: "coin" })), false);
});

test("a publishing draft's note names the one thing that can still change", async () => {
  const { publishingNote } = await import("./launch-review-model");
  const note = publishingNote(publishing({ draft: { ...publishing().draft, venue: "cetus" } })) ?? "";

  // Measured on dev: with the old line on screen, the first-buy field sat
  // outside every locked fieldset and took the caret. That field is open on
  // purpose — the store refuses every edit on a publishing draft except
  // `first_buy` — so the line was the thing that was wrong, not the lock.
  assert.doesNotMatch(note, /These settings are fixed/, "not a claim the screen does not keep");
  assert.match(note, /Only your first buy can still change/);
  // And still no invitation to resume a launch this venue will refuse.
  assert.doesNotMatch(note, /and resume/);
});
