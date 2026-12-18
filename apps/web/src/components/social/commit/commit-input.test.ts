import assert from "node:assert/strict";
import test from "node:test";

import { KAI, STORY_NOW, TIDE, tideFacts } from "../../../../test/fixtures/social/commit/commit-fixtures.ts";
import { FIXTURE_SUI, FIXTURE_USDC, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { SUI_FEE_RESERVE_ATOMS, walletCoinViews } from "../coins/coin-model";
import { grossUp, nothingCoversText, payAtoms } from "../coins/pay-route";
import { commitErrorText, heldDirectInput, heldLadderUsd, heldPayPlan, heldQuoteCoin, heldRoutedInput, heldSaleRefusal, holdOverCapText, HOLD_ROUTE_BUFFER_BPS } from "./commit-input";

const RUNGS = [50, 100, 500, 1000];
/** Kai with no USDC: SUI ($1,410), KSTL ($1,260) and LUMN ($130) can each route into a USDC sale. */
const broke = () => {
  const wallet = fixtureWallet("sponsored", { usdc: 0n });
  return { facts: { ...tideFacts({ viewer: { usdc: 0 } }), wallet }, coins: walletCoinViews(wallet) };
};

test("a hold the sale's own coin covers pays it directly, sized in dollars, with no why", () => {
  const facts = tideFacts();
  const quote = heldQuoteCoin(facts)!;
  const plan = heldPayPlan(facts, 100, quote, undefined);
  assert.ok(plan.pay === "direct");
  const input = heldDirectInput(facts, quote, plan.atoms, STORY_NOW);
  assert.deepEqual([input.payWith, input.typed, input.why, input.whyError], ["USDC", "100", "", null]);
});

test("the sale's coin short: the wallet's other coins are read only then, and SUI routes first, grossed up so the output lands the dollars", () => {
  const { facts, coins } = broke();
  const quote = heldQuoteCoin(facts)!;
  assert.deepEqual(heldPayPlan(facts, 100, quote, undefined), { pay: "unread" });
  const plan = heldPayPlan(facts, 100, quote, coins);
  assert.ok(plan.pay === "routed");
  assert.deepEqual(plan.routes.map((route) => route.coin.symbol), ["SUI", "KSTL", "LUMN"], "SUI, then the largest holding");
  const [sui] = plan.routes;
  // $100 at $3.42 is 29.239766082 SUI; ÷ (1 − 0.5% slippage − 0.3% fee) is 29.475570648 SUI.
  assert.equal(HOLD_ROUTE_BUFFER_BPS, 80);
  assert.equal(sui!.estimateAtoms, 29_475_570_648n);
  assert.equal(sui!.estimateAtoms, grossUp(payAtoms(100, 3.42, 9)!, 50, 30), "one sizing for the check and the estimate");
  const input = heldRoutedInput(facts, sui!, STORY_NOW);
  assert.deepEqual([input.payWith, input.typed], ["SUI", "29.475570648"]);
  // The sale's coin the hold must land: $100 of USDC, which the routed quote's min_out must cover.
  assert.deepEqual(plan.need, { coinType: FIXTURE_USDC, symbol: "USDC", decimals: 6, atoms: 100_000_000n, usd: 100 });
});

test("SUI that covers only by eating its gas reserve is skipped for the next coin", () => {
  const { facts, coins } = broke();
  const need = grossUp(payAtoms(100, 3.42, 9)!, 50, 30);
  const tight = coins.map((coin) => (coin.coinType === FIXTURE_SUI ? { ...coin, atoms: need + SUI_FEE_RESERVE_ATOMS - 1n } : coin));
  const plan = heldPayPlan(facts, 100, heldQuoteCoin(facts)!, tight);
  assert.ok(plan.pay === "routed");
  assert.equal(plan.routes[0]!.coin.symbol, "KSTL");
});

test("nothing covers it: no route, and the refusal names the largest single coin — never a sum", () => {
  const { facts, coins } = broke();
  const plan = heldPayPlan(facts, 1_500, heldQuoteCoin(facts)!, coins);
  assert.equal(plan.pay, "none");
  assert.ok(plan.pay === "none" && plan.most);
  assert.equal(plan.most.symbol, "SUI");
  // SUI's figure keeps its gas reserve (412.36 SUI at $3.42 is $1,410.27) and takes the route's 0.8%, so it reads below the need.
  assert.equal(nothingCoversText(plan.need, plan.most), "No single coin covers $1,500.00. Most: $1,398.98 in SUI. Nothing was sent.");
  const own = tideFacts({ viewer: { usdc: 60 } });
  const short = heldPayPlan(own, 100, heldQuoteCoin(own)!, []);
  assert.ok(short.pay === "none");
  assert.deepEqual(short.most, { usd: 60, symbol: "USDC" }, "the sale's own coin counts when it is the largest");
});

test("a routed hold that would fill the wallet's room exactly stops below it: exact-out lands a little over", () => {
  const { facts: open, coins } = broke();
  // The rungs sit on round caps: $100 of room, and a swap for $100 lands about 100.1.
  const facts = { ...open, sale: { ...open.sale!, walletCap: 100 } };
  const quote = heldQuoteCoin(facts)!;
  assert.deepEqual(heldPayPlan(facts, 100, quote, coins), { pay: "overCap", limitUsd: 100 });
  assert.equal(heldPayPlan(facts, 50, quote, coins).pay, "routed", "half the room leaves the swap space to land");
  assert.equal(heldLadderUsd(facts, quote, coins, RUNGS), 50, "the ladder stops below the rung it couldn't land");
  assert.equal(holdOverCapText(100), "A swap lands slightly over this sale’s $100 wallet limit. Hold for less or use the commit window. Nothing was sent.");
  // Room is what is left: $60 committed of $160 leaves $100, and the words name the limit.
  const partly = { ...facts, sale: { ...facts.sale, walletCap: 160 }, viewer: { ...facts.viewer, committed: 60 } };
  assert.deepEqual(heldPayPlan(partly, 100, heldQuoteCoin(partly)!, coins), { pay: "overCap", limitUsd: 160 });
  // The sale's own coin pays exactly, so it may fill the room to the atom.
  const own = { ...tideFacts({ viewer: { usdc: 500 } }), sale: { ...TIDE, walletCap: 100 } };
  assert.equal(heldPayPlan(own, 100, heldQuoteCoin(own)!, []).pay, "direct");
});

test("a coin already in the sale's coin never routes into itself, and an unpriced or untradable coin never routes", () => {
  const wallet = fixtureWallet("sponsored", { usdc: 1_000_000n });
  const coins = walletCoinViews(wallet).map((coin) => (coin.symbol === "KSTL" ? { ...coin, price: null } : coin.symbol === "LUMN" ? { ...coin, presale: { ...coin.presale!, trading: false } } : coin));
  const facts = { ...tideFacts({ viewer: { usdc: 1 } }), wallet };
  const plan = heldPayPlan(facts, 100, heldQuoteCoin(facts)!, coins);
  assert.ok(plan.pay === "routed");
  assert.deepEqual(plan.routes.map((route) => route.coin.coinType), [FIXTURE_SUI]);
  assert.ok(!plan.routes.some((route) => route.coin.coinType === FIXTURE_USDC));
});

test("a sale coin with no dollar rate is refused before any wallet read, unless its own balance pays at the metadata's price", () => {
  const quoteType = `0x${"b".repeat(64)}::lofi::LOFI`;
  const facts = { ...tideFacts({ sale: { quoteCoin: "LOFI", quoteType, quoteDecimals: 9 } }), wallet: fixtureWallet() };
  const quote = heldQuoteCoin(facts, 0n)!;
  assert.equal(quote.usd, null);
  assert.deepEqual(heldPayPlan(facts, 50, quote, undefined), { pay: "unvalued" });
  const priced = heldQuoteCoin(facts, 1_000_000_000_000n, { ...quote.coin, price: 0.5 })!;
  const plan = heldPayPlan(facts, 50, priced, undefined);
  assert.ok(plan.pay === "direct");
  assert.equal(heldDirectInput(facts, priced, plan.atoms, STORY_NOW).typed, "100");
});

test("the sale coin's spendable balance keeps SUI's fee reserve only when the wallet pays its own fees", () => {
  const sale = { quoteCoin: "SUI" };
  const exact = 1_000_000_000n;
  assert.equal(heldQuoteCoin({ ...tideFacts({ sale }), wallet: fixtureWallet("wallet") }, exact)!.coin.atoms, exact - SUI_FEE_RESERVE_ATOMS);
  assert.equal(heldQuoteCoin({ ...tideFacts({ sale }), wallet: fixtureWallet("sponsored") }, exact)!.coin.atoms, exact);
});

test("the ladder climbs only as far as one coin covers, and waits while the wallet's other coins are unread", () => {
  const facts = tideFacts({ viewer: { usdc: 120 } });
  const quote = heldQuoteCoin(facts)!;
  assert.equal(heldLadderUsd(facts, quote, undefined, RUNGS), null, "short of the top rung and unread: no guess");
  assert.equal(heldLadderUsd(facts, quote, [], RUNGS), 100, "the sale's coin alone");
  const { facts: poor, coins } = broke();
  assert.equal(heldLadderUsd(poor, heldQuoteCoin(poor)!, coins, RUNGS), 1_000, "SUI covers $1,000; the coins are never added up");
  assert.equal(heldLadderUsd(poor, heldQuoteCoin(poor)!, coins.filter((coin) => coin.symbol === "LUMN"), RUNGS), 100);
  const rich = tideFacts({ viewer: { usdc: 5_000 } });
  assert.equal(heldLadderUsd(rich, heldQuoteCoin(rich)!, undefined, RUNGS), 1_000, "the sale's coin covers the top rung: no wallet read needed");
});

test("the sale's own refusals stand whichever coin pays; a short balance alone is no refusal", () => {
  const closed = tideFacts({ viewer: { usdc: 0 } });
  assert.equal(heldSaleRefusal(closed, 100, heldQuoteCoin(closed)!, TIDE.endMs + 1), "Tidal isn't taking commitments");
  const low = tideFacts({ sale: { minCommitment: 500 }, viewer: { usdc: 0 } });
  assert.equal(heldSaleRefusal(low, 100, heldQuoteCoin(low)!, STORY_NOW), "The minimum is $500");
  assert.equal(heldSaleRefusal(closed, 100, heldQuoteCoin(closed)!, STORY_NOW), null);
});

test("a refusal found at the press is the gate's own sentence, verbatim (AC-10)", () => {
  const input = { sale: { ...TIDE, presalePrice: 0.0005 }, viewer: KAI, payWith: "USDC", typed: "250", why: "", whyError: null, blockers: [], nowMs: STORY_NOW } as const;
  assert.equal(commitErrorText("closed", input), "Tidal isn't taking commitments");
  assert.equal(commitErrorText("min", input), "The minimum is $10");
  assert.equal(commitErrorText("cap", input), "The most one wallet can put in is $20,000");
  assert.equal(commitErrorText("insufficient", input), "Not enough to cover it");
  assert.equal(commitErrorText("blocked", input), "That didn’t go through");
  assert.equal(commitErrorText("unreadable", null), "That didn’t go through");
});
