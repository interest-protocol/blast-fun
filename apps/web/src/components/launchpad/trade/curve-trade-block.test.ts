import assert from "node:assert/strict";
import test from "node:test";

import type { ActionState } from "../transaction/action-machine";
import { curveBlock, stepBlock } from "./curve-trade-block";

const calls: string[] = [];
const log = (name: string) => () => void calls.push(name);
const paths = { toAmount: log("amount"), openSide: (side: string) => void calls.push(side), refresh: log("refresh"), rereadBalances: log("balances") };
/** The block's words, whether its press solves it, and everything the press did. */
function press(block: ReturnType<typeof curveBlock>) {
  if (block === null) return null;
  calls.length = 0;
  (block.fix ?? block.goTo)?.();
  return [block.reason, block.fix ? "fix" : "go", ...calls];
}

type Conditions = Parameters<typeof curveBlock>[0];
const ready: Conditions = {
  side: "buy", unresolved: null, reading: false, problem: null, open: true,
  wallet: { signedIn: true, pending: false, problem: null, retry: log("wallet") },
  payment: null, amount: { refusal: null, over: false, unit: "SUI" }, unpriced: false,
};
const when = (over: Partial<Conditions>) => press(curveBlock({ ...ready, ...over }, paths));

test("a curve trade says the first thing in its way, and no press trades", () => {
  assert.equal(when({}), null);
  const over = { refusal: null, over: true, unit: "SUI" } as const;
  const empty = { refusal: "empty", over: false, unit: "SUI" } as const;
  const payment = { reason: "Can’t pay with DEEP. Pick another coin", goTo: log("pick") };
  assert.deepEqual(when({ unresolved: "sell", problem: "Offline" }), ["Check your sell first", "go", "sell"]);
  assert.equal(when({ unresolved: "buy" }), null, "its own unresolved trade is the step's to say");
  assert.deepEqual(when({ problem: "Offline", amount: over }), ["Trading didn’t load. Try again", "fix", "refresh"]);
  assert.equal(when({ reading: true, open: false, amount: empty }), null, "no reason flashes past while the coin is read");
  assert.equal(when({ wallet: { ...ready.wallet!, pending: true }, amount: over }), null);
  assert.deepEqual(when({ open: false, wallet: { ...ready.wallet!, signedIn: false } }), ["This coin isn’t trading right now", "go"]);
  assert.equal(when({ wallet: { ...ready.wallet!, signedIn: false }, amount: empty }), null, "a visitor signs in first");
  assert.deepEqual(when({ wallet: { ...ready.wallet!, problem: "x" }, amount: over }), ["Your wallet didn’t load. Try again", "fix", "wallet"]);
  assert.deepEqual(when({ payment, amount: over }), ["Can’t pay with DEEP. Pick another coin", "go", "pick"]);
  assert.deepEqual(when({ payment: { reason: "Not enough DEEP", short: true, goTo: log("deep") }, amount: over }), ["Not enough DEEP", "go", "deep", "amount"], "a shortage also goes back to the amount");
  assert.deepEqual(when({ amount: empty, unpriced: true }), ["Enter an amount", "go", "amount"]);
  assert.deepEqual(when({ amount: over, unpriced: true }), ["Not enough SUI", "go", "balances", "amount"], "a wallet topped up meanwhile is never stuck");
  assert.deepEqual(when({ unpriced: true }), ["Try another amount", "go", "amount"]);
});

test("a started trade: a sent one with no answer is only checked, a refused one is let go before anything else", () => {
  const actions = { recheck: log("recheck"), cancel: log("cancel") };
  const step = (state: object) => press(stepBlock(state as ActionState<unknown>, "SUI", actions, paths));
  const refused = (code: string, stage = "preview") => step({ phase: "blocked", block: { code, stage, message: "", details: [] } });
  assert.deepEqual(step({ phase: "ambiguous" }), ["Check transaction", "fix", "recheck"]);
  assert.deepEqual(refused("insufficient-balance"), ["Not enough SUI", "go", "cancel", "balances", "amount"]);
  assert.deepEqual(refused("insufficient-balance", "simulation"), ["Not enough SUI for the network fee", "go", "cancel", "refresh"]);
  assert.deepEqual(refused("ineligible"), ["Refresh and try again", "fix", "cancel", "refresh"]);
  for (const phase of ["editing", "review", "signing", "succeeded", "failed", "rejected"]) assert.equal(step({ phase }), null, phase);
});
