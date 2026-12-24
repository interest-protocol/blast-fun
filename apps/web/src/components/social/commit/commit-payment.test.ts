import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import assert from "node:assert/strict";
import test from "node:test";

import type { SocialTradeQuote, SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { QUICK_COMMIT_MAX_IMPACT_BPS, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";
import { STORY_NOW, TIDE, tideFacts } from "../../../../test/fixtures/social/commit/commit-fixtures.ts";
import { FIXTURE_SUI, FIXTURE_USDC, fixtureRoutedQuote, fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { FEEL_HOLD_AMOUNTS_USD } from "#web/components/blast-feel/feel-hold.ts";
import { walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { exactInRetry, exactOutAsk } from "../coins/pay-route";
import { commitOffLine } from "@blast/core/web/contracts/commit.ts";
import type { CommitBlastInput } from "./CommitPanel";
import type { CommitFacts, CommitKit } from "./commit-kit";
import { createCommitQuotes } from "./commit-quote";
import { HOLD_COIN_PRICE_OFF, HOLD_VALUE_UNKNOWN, heldLadderUsd, heldQuoteCoin, holdOverCapText } from "./commit-input";
import { paymentPreview, prepareCommitPayment, prepareLandingPayment } from "./commit-payment";
import { commitSaleOf, commitViewerOf } from "./commit-view";
import { judgeHeldBlast, sendHeldBlast } from "./use-held-blast";

// A wallet with no USDC and 80 SUI at $2.
const wallet = fixtureWallet("sponsored", { usdc: 0n, kstl: 0n, lumn: 0n });
const facts = {
  ...tideFacts({ viewer: { usdc: 0, sui: 80, suiUsd: 2 } }),
  wallet: { ...wallet, coins: wallet.coins!.map((coin) => coin.coin_type === FIXTURE_SUI ? { ...coin, atoms: "80000000000", usd_price: "2" } : coin) },
};
const sui = walletCoinViews(facts.wallet).find((coin) => coin.coinType === FIXTURE_SUI)!;
const input: CommitInput = { sale: TIDE, viewer: facts.viewer, payWith: "SUI", typed: "50", why: "  thesis  ", whyError: null, blockers: [], nowMs: STORY_NOW };
const quoteFor = (request: SocialTradeQuoteRequest): SocialTradeQuote => ({
  ...fixtureTradeQuote(request, { signedIn: true, wallet: fixtureWallet("sponsored", { usdc: 0n }), nowMs: STORY_NOW }),
  amount_out: "99500000", min_out: "99123456",
});
/** The router at SUI = $2: 1,000 SUI atoms buy 2 USDC atoms. */
const AT_TWO = { num: 2n, den: 1_000n };
const routed = (options: Parameters<typeof fixtureRoutedQuote>[2] = { nowMs: STORY_NOW }, rate = AT_TWO, requests: SocialTradeQuoteRequest[] = []): CommitKit["quotePayment"] =>
  async (request) => { requests.push(request); return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, rate, options) }; };
const holdKit = (quotePayment: CommitKit["quotePayment"], read: () => Promise<CommitFacts> = async () => facts, coins: WalletCoinView[] = walletCoinViews(facts.wallet)) => ({
  quotes: createCommitQuotes({ client: createTestQueryClient(), read }),
  walletCoins: { peek: () => coins, read: async () => coins },
  quotePayment,
});

test("held Blast routes from SUI exact-out: one atomic swap-and-USDC-purchase order that lands the dollars asked", async () => {
  const sent: CommitBlastInput[] = [];
  const requests: SocialTradeQuoteRequest[] = [];
  const kit = {
    ...holdKit(routed({ nowMs: STORY_NOW }, AT_TWO, requests)),
    send: (async (_facts, order, options) => {
      sent.push(order);
      assert.deepEqual(options?.source, { entryId: "post", through: "Mira" });
      return { status: "sent", digest: "atomic" };
    }) satisfies CommitKit["send"],
  };
  try {
    const judged = await judgeHeldBlast(kit, TIDE.presaleId, 100, STORY_NOW);
    assert.ok(!("refusal" in judged), JSON.stringify(judged));
    await sendHeldBlast(kit, judged, { entryId: "post", through: "Mira" });
    assert.equal(requests.length, 1);
    // 100 USDC ÷ (1 − 0.5%) is 100,502,513 atoms; + 10 bps of re-route drift, + 1 atom.
    assert.deepEqual([requests[0]!.amount_out, requests[0]!.amount_in], [exactOutAsk(100_000_000n, 50).toString(), undefined]);
    assert.equal(requests[0]!.amount_out, "100603017");
    // The sealed min_out (what lands) is the commitment, and covers the $100.
    assert.deepEqual(sent, [{ payWith: "USDC", pay: 50.3015085, usd: 100.1, quote: 100.100001, why: "", swapQuoteId: "q1.fixture_route_50301508500", quoteAtoms: "100100001", paymentSymbol: "SUI", paymentAtoms: "50301508500", paymentDecimals: 9 }]);
    assert.ok(BigInt(sent[0]!.quoteAtoms!) >= 100_000_000n);
  } finally {
    kit.quotes.dispose();
  }
});

test("a held swap that costs more than the dollars asked, at the wallet's price, is refused", async () => {
  // The router gives $1 a SUI while the wallet says $2: $100 would take $200 of SUI.
  const kit = holdKit(routed({ nowMs: STORY_NOW }, { num: 1n, den: 1_000n }));
  try {
    assert.deepEqual(await judgeHeldBlast(kit, TIDE.presaleId, 50, STORY_NOW), { refusal: HOLD_COIN_PRICE_OFF });
  } finally {
    kit.quotes.dispose();
  }
});

test("a near miss retries the same coin once, exact-in, and the retry counts in the two-quote budget", async () => {
  const sui100 = { ...sui, atoms: 79_980_000_000n };
  const funding = { ...input, typed: "50.3", why: "" };
  // The exact-out ask lands 20 bps short of what it asked: its min_out misses the $100.
  const requests: SocialTradeQuoteRequest[] = [];
  const read = routed({ nowMs: STORY_NOW, shortBps: 20 }, AT_TWO, requests);
  const limits = { maxImpactBps: QUICK_COMMIT_MAX_IMPACT_BPS, quotesLeft: 2 };
  const landed = await prepareLandingPayment(funding, sui100, 100_000_000n, read, () => STORY_NOW, limits);
  assert.ok("order" in landed, JSON.stringify(landed));
  assert.equal(landed.quotes, 2);
  const ask = exactOutAsk(100_000_000n, 50);
  assert.equal(requests[0]!.amount_out, ask.toString());
  assert.equal(requests[1]!.amount_in, exactInRetry(50_301_508_500n, ask, (100_603_017n * 9_980n) / 10_000n).toString(), "the input scaled to reach the ask");
  assert.ok(BigInt(landed.order.quoteAtoms!) >= 100_000_000n);
  // An answer for more than the retry asked never pays, though the wallet holds it.
  const other: typeof read = async (request, signal) => {
    const result = await read(request, signal);
    return request.amount_in === undefined || result.status !== "ok" ? result : { ...result, body: { ...result.body, amount_in: (BigInt(request.amount_in) + 1n).toString() } };
  };
  assert.equal("kind" in await prepareLandingPayment(funding, sui100, 100_000_000n, other, () => STORY_NOW, limits), true);
  // With one quote left there is no retry: the near miss refuses, and another coin may try.
  const once = await prepareLandingPayment(funding, sui100, 100_000_000n, routed({ nowMs: STORY_NOW, shortBps: 20 }), () => STORY_NOW, { maxImpactBps: QUICK_COMMIT_MAX_IMPACT_BPS, quotesLeft: 1 });
  assert.deepEqual(once, { refusal: "Paying with SUI wouldn’t land the full amount. Nothing was sent.", kind: "route", quotes: 1 });
});

test("a hold tries at most two quotes across its coins, and the sale's own refusal never falls through", async () => {
  const rich = fixtureWallet("sponsored", { usdc: 0n });
  const coins = walletCoinViews(rich);
  const richFacts = { ...facts, wallet: rich };
  // Every quote misses: SUI's exact-out and its retry use both quotes, so KSTL is never asked.
  const requests: SocialTradeQuoteRequest[] = [];
  const short: CommitKit["quotePayment"] = async (request) => {
    requests.push(request);
    const quote = fixtureRoutedQuote(request, AT_TWO, { nowMs: STORY_NOW });
    return { status: "ok", httpStatus: 200, body: { ...quote, min_out: "1000" } };
  };
  const kit = holdKit(short, async () => richFacts, coins);
  // Refused routes fall through: SUI's impact is over the cap, so KSTL (at its $0.0021) pays.
  const tried: string[] = [];
  const impact = holdKit(async (request) => {
    tried.push(request.in_coin);
    return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, request.in_coin === FIXTURE_SUI ? AT_TWO : { num: 21n, den: 10_000_000n }, { nowMs: STORY_NOW, impactBps: request.in_coin === FIXTURE_SUI ? 900 : 10 }) };
  }, async () => richFacts, coins);
  try {
    assert.deepEqual(await judgeHeldBlast(kit, TIDE.presaleId, 100, STORY_NOW), { refusal: "Paying with SUI wouldn’t land the full amount. Nothing was sent." });
    assert.deepEqual(requests.map((request) => request.in_coin), [FIXTURE_SUI, FIXTURE_SUI]);
    const judged = await judgeHeldBlast(impact, TIDE.presaleId, 100, STORY_NOW);
    assert.equal(tried.length, 2);
    assert.equal(tried[0], FIXTURE_SUI);
    assert.ok(!("refusal" in judged), JSON.stringify(judged));
    assert.deepEqual([judged.order.paymentSymbol, judged.order.quoteAtoms], ["KSTL", "100100001"]);
  } finally {
    kit.quotes.dispose();
    impact.quotes.dispose();
  }
  // A closed sale stops at once: no quote for any coin.
  const asked: string[] = [];
  const closed = holdKit(async (request) => { asked.push(request.in_coin); return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, AT_TWO, { nowMs: STORY_NOW }) }; }, async () => richFacts, coins);
  try {
    const result = await judgeHeldBlast(closed, TIDE.presaleId, 100, TIDE.endMs);
    assert.ok("refusal" in result);
    assert.deepEqual(asked, []);
  } finally {
    closed.quotes.dispose();
  }
});

test("a hold at exactly the wallet's room refuses before any quote, in words that say why", async () => {
  let asked = 0;
  const capped = { ...facts, sale: { ...facts.sale!, walletCap: 100 } };
  const kit = holdKit(async (request) => { asked += 1; return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, AT_TWO, { nowMs: STORY_NOW }) }; }, async () => capped);
  try {
    assert.deepEqual(await judgeHeldBlast(kit, TIDE.presaleId, 100, STORY_NOW), { refusal: holdOverCapText(100) });
    assert.equal(asked, 0, "no quote is spent on a swap the cap would refuse");
    assert.ok(!("refusal" in await judgeHeldBlast(kit, TIDE.presaleId, 50, STORY_NOW)));
  } finally {
    kit.quotes.dispose();
  }
});

test("a quote that never answers ends at the per-quote cap, and no second coin starts once the budget is spent", async () => {
  const rich = fixtureWallet("sponsored", { usdc: 0n });
  const asked: string[] = [];
  // The router hangs until the hold's own signal ends the request.
  const kit = holdKit((request, signal) => {
    asked.push(request.in_coin);
    return new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
  }, async () => ({ ...facts, wallet: rich }), walletCoinViews(rich));
  const started = Date.now();
  try {
    // A 1.5 s release: the coins' budget is 0.5 s once the 1 s floor is kept, and the quote's cap is what is left.
    const result = await judgeHeldBlast(kit, TIDE.presaleId, 100, STORY_NOW, 1_500);
    assert.deepEqual(result, { refusal: "Couldn’t get a swap quote. Try again." });
    assert.deepEqual(asked, [FIXTURE_SUI], "SUI's quote used the time; KSTL never started");
    assert.ok(Date.now() - started < 2_500, `refused in ${Date.now() - started} ms`);
  } finally {
    kit.quotes.dispose();
  }
});

test("a landing payment: the sale's own coin never swaps, a short-form coin type still matches, and a wallet short on the router's check is a balance refusal", async () => {
  const funding = { ...input, typed: "50.3", why: "" };
  const limits = { maxImpactBps: QUICK_COMMIT_MAX_IMPACT_BPS, quotesLeft: 2 };
  let asked = 0;
  const usdc = { ...sui, coinType: FIXTURE_USDC, symbol: "USDC", decimals: 6, atoms: 1_000_000_000n };
  const counted: CommitKit["quotePayment"] = async (request, signal) => { asked += 1; return routed()(request, signal); };
  assert.deepEqual(await prepareLandingPayment(funding, usdc, 100_000_000n, counted, () => STORY_NOW, limits), { refusal: commitOffLine(["swap_unavailable"]), kind: "route", quotes: 0 });
  assert.equal(asked, 0);
  const short: CommitKit["quotePayment"] = async (request) => ({ status: "ok", httpStatus: 200, body: { ...fixtureRoutedQuote(request, AT_TWO, { nowMs: STORY_NOW }), in_coin: "0x2::sui::SUI" } });
  assert.ok("order" in await prepareLandingPayment(funding, sui, 100_000_000n, short, () => STORY_NOW, limits), "0x2::sui::SUI is SUI");
  const refused: CommitKit["quotePayment"] = async (request) => ({ status: "ok", httpStatus: 200, body: { ...fixtureRoutedQuote(request, AT_TWO, { nowMs: STORY_NOW }), quote_id: null, offer_refused: "insufficient_balance" } });
  assert.deepEqual(await prepareLandingPayment(funding, sui, 100_000_000n, refused, () => STORY_NOW, limits), { refusal: "Not enough to cover it", kind: "balance", quotes: 1 });
});

test("any held coin can pay into a sale quoted in a coin with no dollar rate: the swap's output is the commitment", async () => {
  const sale = { ...TIDE, quoteCoin: "LOFI", quoteType: `0x${"b".repeat(64)}::lofi::LOFI`, quoteDecimals: 9, minCommitment: null, walletCap: null };
  const read: CommitKit["quotePayment"] = async (request) => ({ status: "ok", httpStatus: 200, body: quoteFor(request) });
  const prepared = await prepareCommitPayment({ ...input, sale }, sui, read, () => STORY_NOW);
  assert.ok("order" in prepared, JSON.stringify(prepared));
  assert.deepEqual([prepared.order.payWith, prepared.order.quoteAtoms, prepared.order.paymentSymbol], ["LOFI", "99123456", "SUI"]);
  // A hold has no confirm screen: with no dollar value to size or check, it refuses and asks nothing.
  let asked = 0;
  const kit = holdKit(async (request) => { asked += 1; return { status: "ok", httpStatus: 200, body: quoteFor(request) }; }, async () => ({ ...facts, sale }));
  try {
    assert.deepEqual(await judgeHeldBlast(kit, TIDE.presaleId, 50, STORY_NOW), { refusal: HOLD_VALUE_UNKNOWN });
    assert.equal(asked, 0);
  } finally {
    kit.quotes.dispose();
  }
});

test("a held swap rechecks the indexed price when the swap quote returns", async () => {
  const quoteType = `0x${"b".repeat(64)}::lofi::LOFI`;
  const detail = {
    ...facts.detail,
    presale: { ...facts.detail.presale, quote_type: quoteType, quote_symbol: "LOFI", phase: "open" as const, end_ms: TIDE.endMs },
    quote_price: { usd_price: "0.50", as_of_ms: STORY_NOW - 119_000 },
  };
  const sale = commitSaleOf(detail, { suiUsd: 2 }, STORY_NOW);
  const viewer = commitViewerOf({ wallet: facts.wallet, sale, entry: null, allowlist: null });
  let now = STORY_NOW;
  // 1 SUI ($2) buys 4 LOFI ($0.50); the price read expires while the router answers.
  const kit = holdKit(async (request) => {
    now += 2_000;
    return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, { num: 4n, den: 1n }, { nowMs: STORY_NOW }) };
  }, async () => ({ ...facts, detail, sale, viewer }));
  try {
    const result = await judgeHeldBlast(kit, TIDE.presaleId, 100, () => now);
    assert.equal("refusal" in result ? result.refusal : null, HOLD_VALUE_UNKNOWN);
  } finally {
    kit.quotes.dispose();
  }
});

test("routed payments reject stale quotes, changed pairs or amounts, and unavailable routes", async () => {
  let calls = 0;
  const read: CommitKit["quotePayment"] = async (request) => { calls += 1; return { status: "ok", httpStatus: 200, body: quoteFor(request) }; };
  const prepared = await prepareCommitPayment(input, sui, read, () => STORY_NOW);
  assert.ok(!("refusal" in prepared));
  const quote = quoteFor({ in_coin: FIXTURE_SUI, out_coin: FIXTURE_USDC, side: "sell", amount_in: "50000000000" });
  for (const altered of [
    { ...quote, expires_at_ms: STORY_NOW },
    { ...quote, in_coin: quote.out_coin },
    { ...quote, out_coin: quote.in_coin },
    { ...quote, amount_in: "49000000000" },
    { ...quote, side: "buy" as const },
    { ...quote, slippage_bps: 500 },
    { ...quote, quote_id: null, unavailable_reason: "no_pool" as const },
  ]) {
    const result = await prepareCommitPayment(input, sui, read, () => STORY_NOW, altered);
    assert.ok("refusal" in result);
  }
  assert.equal(calls, 1, "a shown quote is validated without silently replacing it");
});

test("the guaranteed output enforces the minimum, remaining cap and allowlist", async () => {
  const read: CommitKit["quotePayment"] = async (request) => ({ status: "ok", httpStatus: 200, body: quoteFor(request) });
  for (const changed of [
    { ...input, sale: { ...TIDE, minCommitment: 100 } },
    { ...input, viewer: { ...input.viewer, committed: 19_950 } },
    { ...input, sale: { ...TIDE, allowlisted: true }, viewer: { ...input.viewer, allowlist: { on: true, cap: 50 } } },
    { ...input, sale: { ...TIDE, allowlisted: true }, viewer: { ...input.viewer, allowlist: { on: false, cap: null } } },
  ]) assert.ok("refusal" in await prepareCommitPayment(changed, sui, read, () => STORY_NOW));
  assert.deepEqual(await prepareCommitPayment(input, { ...sui, atoms: 49_000_000_000n }, read, () => STORY_NOW), { refusal: "Not enough to cover it", kind: "balance" });
  const quote = quoteFor({ in_coin: FIXTURE_SUI, out_coin: FIXTURE_USDC, side: "sell", amount_in: "50000000000" });
  assert.equal(paymentPreview(input, sui, quote, STORY_NOW).typed, "99.123456");
});

test("a sale closing while the router answers refuses; a failed quote sends nothing", async () => {
  let now = STORY_NOW;
  const closed = await prepareCommitPayment(input, sui, async (request) => {
    now = TIDE.endMs;
    return { status: "ok", httpStatus: 200, body: { ...quoteFor(request), expires_at_ms: now + 20_000 } };
  }, () => now);
  assert.deepEqual(closed, { refusal: "Tidal isn't taking commitments", kind: "sale" });
  const failed = await prepareCommitPayment(input, sui, async () => { throw new Error("offline"); }, () => STORY_NOW);
  assert.ok("refusal" in failed);
});

test("a hold's ladder is bounded by one coin, never a combined balance", () => {
  // 80 SUI less the gas reserve is $159.96; grown 0.8% for the route, it covers $100, not $500.
  assert.equal(heldLadderUsd(facts, heldQuoteCoin(facts), walletCoinViews(facts.wallet), FEEL_HOLD_AMOUNTS_USD), 100);
  const own = { ...facts, viewer: { ...facts.viewer, usdc: 100 } };
  assert.equal(heldLadderUsd(own, heldQuoteCoin(own), [], FEEL_HOLD_AMOUNTS_USD), 100, "the sale's own coin");
  assert.equal(heldLadderUsd(facts, heldQuoteCoin(facts), undefined, FEEL_HOLD_AMOUNTS_USD), null, "unread: the ladder waits");
});

test("a commit with no confirm screen refuses a swap that moves the price too much, or by an unknown amount", async () => {
  const funding = { ...input, typed: "50.3", why: "" };
  const landing = (impactBps: number | null) => prepareLandingPayment(funding, sui, 100_000_000n, routed({ nowMs: STORY_NOW, impactBps }), () => STORY_NOW, { maxImpactBps: QUICK_COMMIT_MAX_IMPACT_BPS, quotesLeft: 2 });
  assert.equal(QUICK_COMMIT_MAX_IMPACT_BPS, 300, "the hold's cap is 3%");
  assert.ok(!("refusal" in await landing(300)));
  assert.deepEqual(await landing(301), { refusal: "Paying with SUI moves its price 3.01%, over the 3% limit. Nothing was sent.", kind: "route", quotes: 1 });
  assert.deepEqual(await landing(null), { refusal: "Paying with SUI has an unknown price impact. Nothing was sent.", kind: "route", quotes: 1 });
  const quoted: CommitKit["quotePayment"] = async (request) => ({ status: "ok", httpStatus: 200, body: { ...quoteFor(request), price_impact_bps: 900 } });
  assert.ok(!("refusal" in await prepareCommitPayment(input, sui, quoted, () => STORY_NOW)), "the commit window shows the route and lets the person decide");
});
