import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";
import type { WalletCoinView } from "../../coins/coin-model.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import {
  curveAmount, curveCandidate, curveControls, curvePays, curvePairMatchesQuote, curveRoute, curveUsd, givenLaunchId, keepCurveSelection, quoteCoinOf, resolvedCurveLaunch, switchedAmount, withQuoteCoin,
  type CurveControlsInput,
} from "./swap-curve-model.ts";
import { actionView, suiCoin, usdcCoin } from "./swap-dialog-model.ts";
import { exactMaxAmount, sellPresetAmount, typedAmount } from "../../trade/trade-ticket.ts";

const MOON_TYPE = `0x${"a".repeat(64)}::moon::MOON`;
const LAUNCH = `0x${"b".repeat(64)}`;
const tradeCoin = { coin_type: MOON_TYPE, symbol: "MOON", name: "Paper Moon", decimals: 9, icon_url: null, usd_price: null, presale_id: null };
const MOON: WalletCoinView = tradableCoinView(tradeCoin);
const SALE: WalletCoinView = tradableCoinView({ ...tradeCoin, presale_id: LAUNCH });

test("the curve trades a token against a base coin and leaves token pairs to the aggregator", () => {
  const comet = tradableCoinView({ ...tradeCoin, coin_type: `0x${"c".repeat(64)}::comet::COMET`, name: "Comet", symbol: "COMET" });
  assert.equal(curveCandidate({ pay: comet, get: MOON }), null);
  assert.deepEqual(curveCandidate({ pay: suiCoin(), get: MOON }), { direction: "buy", coin: MOON });
  assert.deepEqual(curveCandidate({ pay: MOON, get: suiCoin() }), { direction: "sell", coin: MOON });
  assert.equal(curveCandidate({ pay: suiCoin(), get: SALE }), null);
  assert.equal(curveCandidate({ pay: suiCoin(), get: usdcCoin() }), null);
  assert.equal(curveCandidate({ pay: suiCoin(), get: null }), null);
});

test("the opener's launch id counts only for the same coin, and never for a sale", () => {
  assert.equal(givenLaunchId({ to: { ...tradeCoin, launch_id: LAUNCH } }, MOON_TYPE), LAUNCH);
  assert.equal(givenLaunchId({ from: { ...tradeCoin, launch_id: LAUNCH } }, MOON_TYPE), LAUNCH);
  assert.equal(givenLaunchId({ to: tradeCoin }, MOON_TYPE), null);
  assert.equal(givenLaunchId({ to: { ...tradeCoin, presale_id: LAUNCH, launch_id: LAUNCH } }, MOON_TYPE), null);
  assert.equal(givenLaunchId({ to: { ...tradeCoin, launch_id: LAUNCH } }, SUI_COIN_TYPE), null);
});

test("a failed refresh can reuse the opener or cached launch only on Retry", () => {
  const replacement = `0x${"d".repeat(64)}`;
  assert.equal(resolvedCurveLaunch({ status: "error", data: undefined }, false, LAUNCH), null);
  assert.equal(resolvedCurveLaunch({ status: "error", data: undefined }, true, LAUNCH), LAUNCH);
  assert.equal(resolvedCurveLaunch({ status: "error", data: replacement }, true, LAUNCH), replacement);
  assert.equal(resolvedCurveLaunch({ status: "error", data: replacement }, false, LAUNCH), null);
  assert.equal(resolvedCurveLaunch({ status: "success", data: replacement }, true, LAUNCH), replacement);
  assert.equal(resolvedCurveLaunch({ status: "success", data: null }, true, LAUNCH), null);
});

test("route: curve with a launch, pending while it is looked up, swap otherwise", () => {
  const candidate = curveCandidate({ pay: suiCoin(), get: MOON });
  const pending = { pending: true, launchId: null };
  const settled = { pending: false, launchId: null };
  const base = { candidate, enabled: true, migrated: new Set<string>(), otherQuote: new Set<string>() };
  const selected = keepCurveSelection(null, MOON_TYPE, LAUNCH, pending);
  const discovered = keepCurveSelection(null, MOON_TYPE, null, { ...settled, launchId: LAUNCH });
  assert.deepEqual(selected, discovered);
  assert.deepEqual(curveRoute({ ...base, selection: selected }), { kind: "curve", launchId: LAUNCH, direction: "buy", coin: MOON });
  assert.deepEqual(curveRoute({ ...base, selection: keepCurveSelection(null, MOON_TYPE, null, pending) }), { kind: "pending" });
  assert.deepEqual(curveRoute({ ...base, selection: keepCurveSelection(null, MOON_TYPE, null, settled) }), { kind: "swap" });
  assert.deepEqual(curveRoute({ ...base, enabled: false, selection: selected }), { kind: "swap" });
  assert.deepEqual(curveRoute({ ...base, migrated: new Set([MOON_TYPE]), selection: selected }), { kind: "swap" });
  assert.deepEqual(curveRoute({ ...base, candidate: null, selection: null }), { kind: "swap" });
});

test("a coin whose curve is paid in another coin leads to its page; one still read, one without a market and one that left its curve do not", () => {
  const selection = keepCurveSelection(null, MOON_TYPE, LAUNCH, { pending: true, launchId: null });
  const read = { enabled: true, selection, migrated: new Set<string>(), otherQuote: new Set([MOON_TYPE]) };
  for (const pair of [{ pay: suiCoin(), get: MOON }, { pay: MOON, get: suiCoin() }]) {
    assert.deepEqual(curveRoute({ ...read, candidate: curveCandidate(pair) }), { kind: "page", coin: MOON });
  }
  const candidate = curveCandidate({ pay: suiCoin(), get: MOON });
  assert.equal(curveRoute({ ...read, candidate, migrated: new Set([MOON_TYPE]) }).kind, "swap", "it trades in a pool now");
  const none = new Set<string>();
  assert.equal(curveRoute({ ...read, candidate, otherQuote: none, selection: null }).kind, "pending");
  assert.equal(curveRoute({ ...read, candidate, otherQuote: none, selection: { coinType: MOON_TYPE, launchId: null } }).kind, "swap");
});

test("live board and lookup changes cannot replace the route of the selected coin", () => {
  const curve = keepCurveSelection(null, MOON_TYPE, LAUNCH, { pending: true, launchId: null });
  const pool = keepCurveSelection(null, MOON_TYPE, null, { pending: false, launchId: null });
  assert.strictEqual(keepCurveSelection(curve, MOON_TYPE, null, { pending: true, launchId: null }), curve);
  assert.strictEqual(keepCurveSelection(curve, MOON_TYPE, null, { pending: false, launchId: null }), curve);
  assert.strictEqual(keepCurveSelection(pool, MOON_TYPE, LAUNCH, { pending: false, launchId: LAUNCH }), pool);
  assert.equal(keepCurveSelection(curve, null, null, { pending: true, launchId: null }), null);
  const other = `0x${"c".repeat(64)}::other::OTHER`;
  assert.equal(keepCurveSelection(curve, other, null, { pending: true, launchId: null }), null);
});

test("the other side becomes the curve's quote coin; a fitting pair is left alone", () => {
  assert.equal(quoteCoinOf("0x2::sui::SUI", []), suiCoin());
  assert.equal(quoteCoinOf(USDC_COIN_TYPE, []), usdcCoin());
  assert.equal(quoteCoinOf(MOON_TYPE, []), null);
  const heldSui = { ...suiCoin(), atoms: 5n };
  assert.equal(quoteCoinOf(SUI_COIN_TYPE, [heldSui]), heldSui);
  assert.equal(withQuoteCoin({ pay: suiCoin(), get: MOON }, "buy", suiCoin()), null);
  assert.deepEqual(withQuoteCoin({ pay: usdcCoin(), get: MOON }, "buy", suiCoin()), { pay: suiCoin(), get: MOON });
  assert.deepEqual(withQuoteCoin({ pay: MOON, get: usdcCoin() }, "sell", suiCoin()), { pay: MOON, get: suiCoin() });
  assert.equal(switchedAmount({ pay: suiCoin(), get: MOON }, "buy"), "10");
  assert.equal(switchedAmount({ pay: usdcCoin(), get: MOON }, "buy"), "");
});

test("a quote or execution can use only the displayed paid and received coin types", () => {
  assert.equal(curvePairMatchesQuote({ pay: suiCoin(), get: MOON }, "buy", "0x2::sui::SUI", MOON_TYPE), true);
  assert.equal(curvePairMatchesQuote({ pay: usdcCoin(), get: MOON }, "buy", SUI_COIN_TYPE, MOON_TYPE), false);
  assert.equal(curvePairMatchesQuote({ pay: suiCoin(), get: MOON }, "buy", SUI_COIN_TYPE, USDC_COIN_TYPE), false);
  assert.equal(curvePairMatchesQuote({ pay: MOON, get: suiCoin() }, "sell", SUI_COIN_TYPE, MOON_TYPE), true);
  assert.equal(curvePairMatchesQuote({ pay: MOON, get: usdcCoin() }, "sell", SUI_COIN_TYPE, MOON_TYPE), false);
  assert.equal(curvePairMatchesQuote({ pay: MOON, get: null }, "sell", SUI_COIN_TYPE, MOON_TYPE), false);
});

test("Max trades every atom, past the places its field shows; anything else trades what is typed", () => {
  const max = exactMaxAmount({ atoms: 4_583_904_703_412n, decimals: 9 });
  const pay = { atoms: 4_583_904_703_412n, decimals: 9 };
  assert.deepEqual([max.typed, curveAmount(max, { ...pay, atoms: 1n })], ["4,583.904703", "4,583.904703412"]);
  assert.equal(curveAmount(sellPresetAmount("max", pay), pay), "4,583.904703412", "picked while the route was still read");
  assert.equal(curveAmount(sellPresetAmount("50", pay), pay), "2,291.952351706");
  assert.equal(curveAmount(typedAmount("4583.9", 9), pay), "4,583.9");
  assert.deepEqual(curvePays(max, "4,583.904703412", "sell", "MOON"), { label: "You sell", exact: "4,583.904703412 MOON" }, "the digits its field leaves out have their own row");
  assert.equal(curvePays(typedAmount("4583.9", 9), "4,583.9", "sell", "MOON"), null);
  assert.equal(curvePays(max, "4,583.904703412", "buy", "SUI")!.label, "You send", "a buy that fills the curve is refunded in part");
});

test("dollars: the quote amount at its rate, the dash without one", () => {
  assert.equal(curveUsd(10_000_000_000n, 9, "3.2"), "≈ $32.00");
  assert.equal(curveUsd(null, 9, "3.2"), "");
  assert.equal(curveUsd(1n, 9, null), "");
});

const editing: ActionState<unknown> = { phase: "editing", input: {}, attempt: 0, notice: null };
const input: CurveControlsInput = {
  pair: { pay: suiCoin(), get: MOON }, direction: "buy", signedIn: true, refusal: null, amountAtoms: 10_000_000_000n, balance: 140_000_000_000n, walletPending: false,
  curve: { status: "ok", live: true }, estimate: { out: 1n, min: 1n, outText: "655,290" }, unpriced: false, state: editing, moved: false,
  lastTrade: null, repeatQuestion: null,
  rows: { facts: { minimum: { text: "648,737 MOON", exact: "648,737 MOON" }, blastFee: "1%", network: "Paid by Blast", rate: null, slippage: "0.5%", route: "Blast curve" }, feeLabel: "Curve fee" },
};
const pair = input.pair;

test("ready: the get line, the rows and Buy", () => {
  const controls = curveControls(input);
  assert.deepEqual(controls.out, { text: "655,290", muted: false });
  assert.deepEqual(actionView(pair, controls), { action: { verb: "Buy MOON", buys: true }, error: null, notice: null });
  assert.equal(controls.rows.facts, input.rows.facts);
});

test("while the wallet is read the button waits, and a closed curve still says so", () => {
  const waiting = { ...input, walletPending: true, balance: null };
  for (const signedIn of [true, false]) assert.deepEqual(actionView(pair, curveControls({ ...waiting, signedIn })).action, { verb: "Buy MOON", waiting: true });
  assert.equal(actionView(pair, curveControls({ ...waiting, curve: { status: "ok", live: false } })).action.block?.reason, "This coin isn’t trading right now");
});

test("off: no amount, not enough, no price, reading, closed curve", () => {
  assert.equal(actionView(pair, curveControls({ ...input, refusal: "empty", amountAtoms: null, estimate: null })).action.block?.reason, "Enter an amount");
  assert.deepEqual(actionView(pair, curveControls({ ...input, balance: 1n })).action.block, { reason: "Not enough SUI", tone: "wrong", field: "pay", short: true });
  assert.equal(actionView(pair, curveControls({ ...input, estimate: null, unpriced: true })).action.block?.reason, "Try another amount");
  const reading = curveControls({ ...input, curve: { status: "reading" }, estimate: null });
  assert.equal(reading.cta.enabled, false);
  assert.deepEqual(reading.out, { text: "", muted: true });
  for (const signedIn of [true, false]) {
    assert.deepEqual(actionView(pair, curveControls({ ...input, signedIn, curve: { status: "ok", live: false }, refusal: "empty", amountAtoms: null, estimate: null })).action.block, { reason: "This coin isn’t trading right now", tone: "wrong" }, "neither signing in nor an amount opens it");
  }
  assert.equal(actionView(pair, curveControls({ ...input, refusal: "precision", amountAtoms: null, estimate: null })).action.block?.field, "pay");
  assert.equal(actionView(pair, reading).action.waiting, true);
});

test("in flight: Buying; confirmed: Bought; a lost answer: looked for, then free with a warning", () => {
  const review = { id: "r", facts: [], signer: { kind: "privy" as const, address: "0x1", chain: null }, deploymentFingerprint: "f", transactionBytes: new Uint8Array() };
  for (const state of [{ phase: "preflighting", purpose: "submit", input: {}, attempt: 1 }, { phase: "signing", review, input: {}, attempt: 1 }, { phase: "choosing-signer", input: {}, attempt: 1 }] as ActionState<unknown>[]) {
    assert.equal(actionView(pair, curveControls({ ...input, state })).action.working, "Buying…", state.phase);
  }
  const done = curveControls({ ...input, state: { phase: "succeeded", review, digest: "d", explorerUrl: null, input: {}, attempt: 1 } });
  assert.equal(done.locked, true);
  assert.deepEqual(actionView(pair, done).action, { verb: "Buy MOON", done: "Bought" });
  const pending = curveControls({ ...input, state: { phase: "ambiguous", review, digest: "d", reason: "confirmation-pending", message: "m", input: {}, attempt: 1 } });
  assert.equal(pending.locked, true);
  assert.equal(actionView(pair, pending).action.working, "Checking your last buy");
  const reloaded = curveControls({ ...input, lastTrade: { side: "sell", now: "checking" } });
  assert.deepEqual([reloaded.locked, reloaded.cta.enabled, actionView(pair, reloaded).action.working], [true, false, "Checking your last sell"]);
  const unsure = actionView(pair, curveControls({ ...input, lastTrade: { side: "buy", now: "unsure" } }));
  assert.deepEqual([unsure.action, unsure.error, unsure.notice], [{ verb: "Buy MOON", buys: true }, null, "Your last buy may still go through. Blast on another device won’t warn you about it. Check your activity before you buy again."]);
  const refused = actionView(pair, curveControls({ ...input, lastTrade: { side: "buy", now: "unsure" }, state: { ...editing, notice: { tone: "caution", message: "The wallet did not connect." } } }));
  assert.deepEqual([refused.error, refused.notice], ["The wallet did not connect.", null], "the warning never hides a problem");
});

test("a second buy while the last may still go through is asked about on the button, before a moved price", () => {
  const question = "You may buy twice. Confirm buy";
  const unsure = { ...input, lastTrade: { side: "buy", now: "unsure" } as const, repeatQuestion: question };
  assert.equal(actionView(pair, curveControls(unsure)).action.verb, question);
  const moved = curveControls({ ...unsure, moved: true });
  assert.deepEqual([actionView(pair, moved).action.verb, moved.rows.priceChanged], [question, true]);
  assert.equal(curveControls({ ...unsure, balance: 1n }).review, null, "nothing to confirm while the button is off");
});

test("a network fee Blast cannot pay is a calm question, and Buy stays on", () => {
  const state: ActionState<unknown> = { phase: "blocked", block: { stage: "simulation", code: "wallet-pays-fee", message: "Blast can’t pay.", details: [], maxFeeMist: 1n }, input: {}, attempt: 1 };
  assert.deepEqual(actionView(pair, curveControls({ ...input, state })), { action: { verb: "Buy MOON", buys: true }, error: null, notice: "Blast can’t pay." });
});

test("curve read errors carry a support code; a moved price is confirmed on the button", () => {
  const failed = curveControls({ ...input, state: { phase: "failed", stage: "execution", message: "The curve refused. Code: x. Reference: ref1.", digest: null, explorerUrl: null, input: {}, attempt: 1 } });
  assert.equal(actionView(pair, failed).error, "The curve refused. Code: x. Reference: ref1.");
  assert.equal(failed.cta.enabled, true, "a failed press can be pressed again");
  const blocked = curveControls({ ...input, state: { phase: "blocked", block: { stage: "preview", code: "insufficient-balance", message: "Your wallet holds 1 SUI, less than this buy.", details: [] }, input: {}, attempt: 1 } });
  assert.equal(blocked.quoteError, "Your wallet holds 1 SUI, less than this buy.");
  const moved = curveControls({ ...input, moved: true });
  assert.deepEqual([actionView(pair, moved).action.verb, actionView(pair, moved).error, moved.rows.priceChanged], ["Price changed. Confirm buy", null, true]);
  assert.equal(curveControls({ ...input, moved: true, balance: 1n }).review, null, "nothing to confirm while the button is off");
  assert.equal(curveControls({ ...input, curve: { status: "unavailable" }, estimate: null }).quoteError, "The launch could not be read from Sui. Code: service_unavailable.");
});
