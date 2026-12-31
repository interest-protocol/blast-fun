import assert from "node:assert/strict";
import test from "node:test";

import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { commitRefusal, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";

import { KAI, STORY_NOW, TIDE } from "../../../../test/fixtures/social/commit/commit-fixtures.ts";
import { ODD_AMOUNTS } from "../../../../test/fixtures/social/odd-amounts.ts";
import { BALANCE_FAILED, plainText, typedProblem } from "../trade/trade-ticket.ts";
import { commitButton, type CommitButtonState } from "./commit-button.ts";

const SIGNED_IN = { signedIn: true };
const READY = { status: "ready", atoms: 1n } as const;

/** What the button says for one state of the form, and which path a press takes. */
function said(input: Partial<CommitInput> = {}, state: Partial<CommitButtonState> = {}) {
  const calls: string[] = [];
  const path = (name: string) => () => { calls.push(name); };
  const full: CommitInput = { sale: TIDE, viewer: KAI, payWith: "USDC", typed: "50", why: "", whyError: null, blockers: [], nowMs: STORY_NOW, ...input };
  const { verb, block, waiting, working, onPress } = commitButton({
    session: SIGNED_IN, active: true, working: null, input: full, refusal: commitRefusal(full), pays: exactDecimal(full.typed),
    route: null, paySymbol: "USDC", balance: READY, short: false, ...state,
  }, { signIn: path("sign in"), commit: path("commit"), deposit: path("deposit"), refreshQuote: path("refresh"), focusAmount: path("amount"), pickCoin: path("coins"), openMessage: path("message"), readAgain: path("read again") });
  if (block) (block.fix ?? block.goTo)?.();
  else if (!waiting && !working) onPress();
  const wait = working ?? waiting;
  return [block?.reason ?? (wait ? `… ${wait === true ? "" : wait}`.trim() : verb), calls[0] ?? null];
}

test("a covered amount commits, and the button says what leaves the wallet in the coin it pays with", () => {
  assert.deepEqual(said(), ["Buy allocation · $50", "commit"]);
  assert.deepEqual(said({}, { route: "ready", pays: exactDecimal("12.5"), paySymbol: "WAL" }), ["Buy allocation · 12.5 WAL", "commit"]);
  assert.deepEqual(said({ typed: "12.5" }), ["Buy allocation · $12.50", "commit"]);
  assert.deepEqual(said({}, { route: "ready", pays: exactDecimal("0.004"), paySymbol: "SUI" }), ["Buy allocation · 0.004 SUI", "commit"], "a small amount is never 0");
});

test("an amount that cannot go through says why, and a press leads to the fix", () => {
  assert.deepEqual(said({ typed: "" }), ["Enter an amount", "amount"]);
  assert.deepEqual(said({ sale: { ...TIDE, minCommitment: 10 }, typed: "5" }), ["Minimum is $10", "amount"]);
  assert.deepEqual(said({ sale: { ...TIDE, walletCap: 25_000 }, viewer: { ...KAI, usdc: 60_000 }, typed: "26000" }), ["Wallet limit is $25,000", "amount"]);
  assert.deepEqual(said({ whyError: "Links aren’t allowed in a why." }), ["Fix your thesis", "message"]);
  assert.deepEqual(said({ viewer: { ...KAI, usdc: 1 } }), ["Add USDC", "deposit"]);
  assert.deepEqual(said({}, { short: true, refusal: "insufficient" }), ["Add USDC", "deposit"], "the wallet's own fresh balance counts too");
});

// Fails if a presale takes 5 for "-5" or 13 for "1e-3", or hides why behind the route's or the limit's words.
for (const [typed, reason] of ODD_AMOUNTS) {
  test(`an amount of ${typed} commits nothing and says why`, () => {
    const state = { problem: typedProblem(plainText(typed), 6), pays: null };
    assert.deepEqual(said({ typed }, state), [reason, "amount"]);
    assert.deepEqual(said({ typed }, { ...state, route: "idle", paySymbol: "WAL" }), [reason, "amount"], "paying with another coin");
    assert.deepEqual(said({ typed, nowMs: TIDE.endMs + 1 }, state), ["Not taking commitments now", null], "a closed sale still says so first");
  });
}

test("nothing in the form helps a sale that takes no commitment, so the press leads nowhere", () => {
  assert.deepEqual(said({ nowMs: TIDE.endMs + 1 }), ["Not taking commitments now", null]);
  assert.deepEqual(said({ sale: { ...TIDE, allowlisted: true }, viewer: { ...KAI, allowlist: { on: false, cap: null } } }), ["You’re not on the allowlist", null]);
  assert.deepEqual(said({}, { refusal: "allocation_used" }), ["Wallet limit reached", null]);
  assert.deepEqual(said({ blockers: ["presale_not_deployed"] }), ["Not open yet", null]);
  assert.deepEqual(said({ sale: { ...TIDE, hardCapped: true, remainingAtoms: "0" } }), ["Raise is full", null]);
  assert.deepEqual(said({ sale: { ...TIDE, hardCapped: false, remainingAtoms: "0" } }), ["Buy allocation · $50", "commit"], "a raise without a cap goes past its target");
  assert.deepEqual(said({ blockers: ["allowlist_unavailable"] }), ["Allowlist didn’t load. Try again", "read again"]);
  assert.deepEqual(said({ blockers: ["allowlist_unavailable"] }, { readingAgain: true }), ["… Checking the allowlist", null]);
  assert.deepEqual(said({ blockers: ["wallet_missing"] }), ["… Setting up your wallet…", null]);
});

test("while something is read the button waits, and a failed read is one press away", () => {
  assert.deepEqual(said({}, { session: { signedIn: false, sessionPending: true } }), ["… Restoring your session", null]);
  assert.deepEqual(said({}, { session: { signedIn: false } }), ["Sign in", "sign in"]);
  assert.deepEqual(said({}, { active: false }), ["…", null]);
  assert.deepEqual(said({}, { active: false, session: { signedIn: false } }), ["…", null], "a closing dialog opens no sign-in");
  assert.deepEqual(said({}, { balance: { status: "loading" } }), ["… Checking your balance", null]);
  const read: string[] = [];
  const retry = () => { read.push("balance"); };
  assert.deepEqual(said({}, { balance: { status: "unavailable", retry } }), [BALANCE_FAILED, null]);
  assert.deepEqual(read, ["balance"]);
  assert.deepEqual(said({}, { balance: { status: "unavailable", retry: null } }), ["Balance didn’t load", null]);
  assert.deepEqual(said({ viewer: { ...KAI, usdc: 1 } }, { balance: { status: "loading" } }), ["… Checking your balance", null], "an old balance never asks for a deposit");
});

test("paying with another coin, its route is said on the button and never commits before it is ready", () => {
  const route = (state: CommitButtonState["route"], short = false) => said({ typed: "" }, { route: state, short, paySymbol: "WAL" });
  assert.deepEqual(route("idle"), ["Enter an amount", "amount"]);
  assert.deepEqual(route("quoting"), ["… Finding a route", null]);
  assert.deepEqual(route("quoting", true), ["Not enough WAL", "amount"], "a known shortfall does not wait for a route");
  assert.deepEqual(route("no-route"), ["No route. Try another coin", "coins"]);
  assert.deepEqual(route("unsupported"), ["Pay with another coin", "coins"]);
  assert.deepEqual(route("unsupported", true), ["Pay with another coin", "coins"], "less of a coin that cannot pay is no way on");
  assert.deepEqual(route("insufficient-balance"), ["Not enough WAL", "amount"]);
  assert.deepEqual(route("expired"), ["Quote expired. Refresh it", "refresh"]);
  assert.deepEqual(route("temporary-error"), ["Couldn’t get a price. Try again", "refresh"]);
  assert.deepEqual(said({}, { route: "ready", short: true, paySymbol: "WAL" }), ["Not enough WAL", "amount"]);
  assert.deepEqual(said({ nowMs: TIDE.endMs + 1 }, { route: "quoting" }), ["Not taking commitments now", null]);
});
