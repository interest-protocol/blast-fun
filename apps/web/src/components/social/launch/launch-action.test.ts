import assert from "node:assert/strict";
import test from "node:test";

import type { LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { BALANCE_FAILED } from "../trade/trade-ticket.ts";
import { launchBlocks, launchWait, paymentDetail } from "./launch-action.ts";
import type { LaunchPayment } from "./launch-payment.ts";
import { initialLaunchState, type LaunchState } from "./launch-store.ts";

const initial = initialLaunchState({ rules: null, publish: { available: true, reasons: [] } });
const base: LaunchState = {
  ...initial, draft: { ...initial.draft, name: "Pip", symbol: "PIP" },
  phase: "ready", checkingWallet: false, networkFees: "wallet", selfAddress: "0x1", amountsFor: null, logoUrl: "/pip.webp",
};
const covered = {
  costs: { separate: false }, short: null, refusal: null, routeRetry: null, failed: undefined, eligible: false, restoring: false, quoting: false, loading: false,
} as unknown as LaunchPayment;
const NO_LINK: LaunchIssue = { section: "details", path: "site", message: "Use a full link" };

/** The words of each block, and whether its press solves it, leads somewhere or does nothing. */
function said(state: Partial<LaunchState> = {}, payment: Partial<LaunchPayment> = {}, issues: readonly LaunchIssue[] = [], amountsHidden = false) {
  const calls: string[] = [];
  const blocks = launchBlocks({ ...base, ...state }, { ...covered, ...payment } as LaunchPayment, issues, { deposit: () => calls.push("deposit"), amountsHidden });
  return { calls, blocks, words: blocks.map(({ reason, fix, goTo }) => [reason, fix ? "fix" : goTo ? "go" : "off"]) };
}

test("money stands on the button before what the form misses, and each says what a press does", () => {
  const short = { short: "Add 0.57 SUI" };
  const both = said({}, short, [NO_LINK]);
  assert.deepEqual(both.words, [["Add 0.57 SUI", "fix"], ["Fix the links to launch", "go"]]);
  both.blocks[0]!.fix!();
  assert.deepEqual(both.calls, ["deposit"]);
  assert.deepEqual(said({}, short, [], true).words, [["Add funds", "fix"]], "next to a known cost the amount would give a hidden balance away");
  const retry = () => {};
  const { blocks: [unread] } = said({}, { failed: { status: "unavailable", retry } });
  assert.deepEqual([unread!.reason, unread!.tone, unread!.goTo], [BALANCE_FAILED, "wrong", retry]);
  assert.deepEqual(said({}, { ...short, routeRetry: retry }).words, [["Try the swap quote again", "fix"]]);
});

test("a draft that cannot be saved or verified comes before everything else", () => {
  const payment = { short: "Add 0.57 SUI" };
  assert.deepEqual(said({ saveConflict: true }, payment, [NO_LINK]).words, [["Draft saving is paused", "go"]]);
  assert.deepEqual(said({ staleDraft: true }, payment, [NO_LINK]).words, [["Reload to verify your saved draft", "fix"]]);
});

test("what a launch under way already sent cannot be changed, so its reason leads nowhere", () => {
  assert.deepEqual(said({ logoFailed: true }, {}, [NO_LINK]).words, [["Upload the logo again", "go"]]);
  assert.deepEqual(said({ logoFailed: true, publishing: true }, {}, [NO_LINK]).words, [["Upload the logo again", "off"]]);
});

test("an unverified wallet is named only once the lookup is over", () => {
  const failed = { status: "unavailable", retry: null } as const;
  assert.deepEqual(said({ checkingWallet: true }, { failed }).words, []);
  assert.deepEqual(said({}, { failed }).words, [["Verify your selected wallet to launch", "go"]]);
  assert.deepEqual(said({}, { costs: null }).words, [["Launch costs unavailable", "off"]]);
});

test("nothing blocks a ready launch, one that is running, or one that is done", () => {
  for (const [state, payment] of [[{}, { eligible: true }], [{ sheetOpen: true }, {}], [{ publishedLaunchId: "0x2" }, {}]] as const) {
    assert.deepEqual(said(state, { short: "Add 1 SUI", ...payment }, [NO_LINK]).words, []);
  }
});

test("the wait is read out by its cause", () => {
  const wait = (state: Partial<LaunchState>, payment: Partial<LaunchPayment>) => launchWait({ ...base, ...state }, { ...covered, ...payment } as LaunchPayment, []);
  assert.equal(wait({ checkingWallet: true }, { loading: true }), "Checking your wallet");
  assert.equal(wait({}, { restoring: true, loading: true }), "Checking launch progress");
  assert.equal(wait({}, { quoting: true, loading: true }), "Getting swap quotes");
  assert.equal(wait({}, { loading: true }), "Checking SUI balance");
  assert.equal(wait({}, {}), "Updating draft");
});

test("a refusal or a failure's code stays in words above the button, unless it names a hidden balance", () => {
  const detail = (payment: Partial<LaunchPayment>, hidden = false) => paymentDetail({ ...covered, ...payment } as LaunchPayment, hidden);
  assert.equal(detail({ refusal: "No single coin covers $50.00." }), "No single coin covers $50.00.");
  assert.equal(detail({ refusal: "No single coin covers $50.00." }, true), null);
  assert.match(detail({ failed: { status: "unavailable", code: "request_failed", requestId: "launch-12", retry: () => {} } })!, /Code: request_failed\. Reference: launch-12\./);
  assert.equal(detail({}), null);
});
