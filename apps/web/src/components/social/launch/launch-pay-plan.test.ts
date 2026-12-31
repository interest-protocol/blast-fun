import assert from "node:assert/strict";
import test from "node:test";

import { TransactionError, type ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";

import { PublicError, splitDiagnostic } from "#web/lib/errors.ts";

import { listenersOf, olderSafari } from "../../../../test/fixtures/older-safari.ts";
import { fixtureRoutedQuote } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "../coins/coin-model";
import type { TradeQuoteRead } from "../trade/trade-quotes";
import {
  launchQuoteFields, launchSpentSui, planExpiresAtMs, planLaunchPay, reviewedDrift, routedLines, withExactBalances,
  type LaunchPayInput, type LaunchPayPlan, type LaunchPayResult, type PayCoin,
} from "./launch-pay-plan";
import { dryRunReason, LaunchMayExist, LaunchReviewAgain, quoteExpired, routedRefusal } from "./launch-pay-refusal";
import { launchProgressKey, launchReceipt, publishLaunch, refusalMessage, type LaunchPaymentRouting } from "./launch-publish-flow";

const NOW = 1_800_000_000_000;

/** Amounts join their tickers with a no-break space; the assertions read plain spaces. */
const plain = (text: string) => text.replace(/\u00a0/g, " ");
const matchText = (actual: string, expected: RegExp, message?: string) => assert.match(plain(actual), expected, message);
const plainResult = (result: LaunchPayResult) => "refusal" in result ? { ...result, refusal: plain(result.refusal) } : result;
const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const CREATOR = `0x${"c1".repeat(32)}`;
const SUI_ATOMS = 1_000_000_000n;

function coin(coinType: string, symbol: string, decimals: number, whole: number, price: number | null): WalletCoinView {
  const atoms = BigInt(Math.round(whole * 10 ** decimals));
  return { key: symbol.toLowerCase(), coinType, symbol, name: symbol, decimals, atoms, amount: whole, price, value: price === null ? null : whole * price, iconUrl: null, round: false, presale: null };
}
const sui = (whole: number) => coin(SUI_COIN_TYPE, "SUI", 9, whole, 2.5);
const usdc = (whole: number) => coin(USDC_COIN_TYPE, "USDC", 6, whole, 1);
const deep = (whole: number) => coin(DEEP, "DEEP", 6, whole, 0.2);
const USDC: PayCoin = { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 };
const SUI: PayCoin = { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 };

/** Atoms out per atom in, by pair, at the wallet's prices (SUI $2.50, DEEP $0.20). */
const RATES: Readonly<Record<string, Readonly<{ num: bigint; den: bigint }>>> = {
  [`${USDC_COIN_TYPE}>${SUI_COIN_TYPE}`]: { num: 400n, den: 1n },
  [`${SUI_COIN_TYPE}>${USDC_COIN_TYPE}`]: { num: 1n, den: 400n },
  [`${DEEP}>${SUI_COIN_TYPE}`]: { num: 80n, den: 1n },
  [`${DEEP}>${USDC_COIN_TYPE}`]: { num: 1n, den: 5n },
  [`${USDC_COIN_TYPE}>${DEEP}`]: { num: 5n, den: 1n },
  [`${SUI_COIN_TYPE}>${DEEP}`]: { num: 1n, den: 80n },
};

type Quoting = Readonly<{ impactBps?: number | null; shortBps?: number; worse?: bigint; refuse?: "insufficient_balance" }>;

/** The trade quote route at flat rates; `worse` (bps) makes every input dearer. Records what was asked. */
function router(options: Quoting = {}) {
  const asked: SocialTradeQuoteRequest[] = [];
  const read: TradeQuoteRead = async (request) => {
    asked.push(request);
    const base = RATES[`${request.in_coin}>${request.out_coin}`];
    if (!base) return { status: "ok", quote: { ...fixtureRoutedQuote(request, { num: 1n, den: 1n }, { nowMs: NOW }), unavailable_reason: "no_pool", quote_id: null } };
    const rate = options.worse ? { num: base.num * 10_000n, den: base.den * (10_000n + options.worse) } : base;
    // The near miss only on the exact-out ask: the exact-in retry lands what it says.
    const shortBps = request.amount_out !== undefined ? options.shortBps : undefined;
    const quote = fixtureRoutedQuote(request, rate, { nowMs: NOW, impactBps: options.impactBps, ...(shortBps ? { shortBps } : {}) });
    return { status: "ok", quote: options.refuse ? { ...quote, offer_refused: options.refuse, quote_id: null } : quote };
  };
  return { read, asked };
}

function plan(input: Partial<LaunchPayInput> & Pick<LaunchPayInput, "coins" | "read">): Promise<LaunchPayResult> {
  return planLaunchPay({ quoteCoin: USDC, fee: 0n, buy: 0n, gas: 2n * SUI_ATOMS, now: () => NOW, ...input });
}

function planOf(result: LaunchPayResult): LaunchPayPlan {
  assert.ok("plan" in result, "refusal" in result ? result.refusal : "no plan");
  return result.plan;
}

test("a wallet that covers both payments in their own coins pays them directly, with no quote", async () => {
  const { read, asked } = router();
  const direct = planOf(await plan({ coins: [sui(10), usdc(0)], quoteCoin: SUI, fee: 2n * SUI_ATOMS, buy: 5n * SUI_ATOMS, read }));
  assert.deepEqual(direct, { fee: "direct", firstBuy: "direct", routes: [], spentSui: 7n * SUI_ATOMS });
  const separate = planOf(await plan({ coins: [sui(3), usdc(60)], fee: SUI_ATOMS, buy: 50_000_000n, read }));
  assert.deepEqual(separate, { fee: "direct", firstBuy: "direct", routes: [], spentSui: SUI_ATOMS });
  assert.deepEqual(launchQuoteFields(direct), {});
  assert.equal(asked.length, 0);
});

test("a short fee is swapped from another coin, exact-out, and the review names both amounts", async () => {
  const { read, asked } = router();
  // SUI covers gas but not the 2 SUI fee; the first buy's USDC is spoken for, the rest pays the fee.
  const routed = planOf(await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, read }));
  assert.equal(routed.fee, "routed");
  assert.equal(routed.firstBuy, "direct");
  assert.equal(routed.routes.length, 1);
  const [fee] = routed.routes;
  assert.equal(fee!.field, "fee_quote_id");
  assert.equal(fee!.pay.symbol, "USDC");
  assert.ok(fee!.minOut >= 2n * SUI_ATOMS, "the sealed minimum covers the fee");
  assert.ok(fee!.amountIn <= 10_000_000n, "within the 10 USDC the first buy leaves");
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.amount_out !== undefined, true, "asked exact-out");
  matchText(routedLines(routed)[0]!, /^Fee: 5\.0\d USDC → 2 SUI$/);
  assert.deepEqual(Object.keys(launchQuoteFields(routed)), ["fee_quote_id"]);
  assert.equal(routed.spentSui, 0n, "no SUI pays the fee directly");
  assert.equal(planExpiresAtMs(routed), NOW + 20_000);

  // Only 2 USDC beside the first buy: nothing covers the fee, so the refusal gives the figures and the old way out.
  const refused = await plan({ coins: [sui(3), usdc(52)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, read });
  assert.ok("refusal" in refused);
  assert.equal(refused.action, "fund");
  assert.equal(plain(refused.refusal), "No single coin covers 2 SUI ($5.00). Most: $1.98 in USDC. Nothing was sent. Add 1 SUI to continue.");
});

// Astra, 2026-12-31: in Safari 16.4 to 17.3 each quote threw before it was asked, so no payment could be routed.
test("a payment is routed in older Safari too, until the trader leaves, and nothing listens on", async (t) => {
  olderSafari(t);
  const { read } = router();
  const page = new AbortController();
  const listening = listenersOf(t, page.signal);
  const input = { coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, signal: page.signal };
  assert.equal(planOf(await plan({ ...input, read })).fee, "routed");
  assert.equal(listening(), 0);
  const hangs: TradeQuoteRead = (_, signal) => new Promise((_resolve, reject) => {
    signal!.addEventListener("abort", () => reject(signal!.reason));
  });
  const left = plan({ ...input, read: hangs });
  assert.equal(listening(), 1);
  page.abort(new Error("left"));
  await assert.rejects(left, /left/);
  assert.equal(listening(), 0);
});

test("a swap price that never comes is given up after 15 seconds, and nothing can be sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked = Promise.withResolvers<void>();
  const hangs: TradeQuoteRead = (_, signal) => new Promise((_resolve, reject) => {
    signal!.addEventListener("abort", () => reject(signal!.reason));
    asked.resolve();
  });
  let settled = false;
  const planned = plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, read: hangs }).finally(() => { settled = true; });
  await asked.promise;
  t.mock.timers.tick(14_999);
  await new Promise(setImmediate);
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  const result = await planned;
  assert.ok(!("plan" in result), JSON.stringify(result, (_, value) => typeof value === "bigint" ? String(value) : value));
});

test("a short first buy is swapped from SUI after the launch’s own SUI and gas are kept", async () => {
  const { read } = router();
  const fee = SUI_ATOMS;
  const gas = 2n * SUI_ATOMS;
  // spendableAtoms keeps the 0.02 reserve; the launch keeps the fee and the rest of the gas.
  assert.equal(launchSpentSui(fee, gas), fee + gas - SUI_FEE_RESERVE_ATOMS);
  const routed = planOf(await plan({ coins: [sui(30), usdc(0)], fee, buy: 50_000_000n, gas, read }));
  assert.equal(routed.fee, "direct");
  assert.equal(routed.firstBuy, "routed");
  const [buy] = routed.routes;
  assert.equal(buy!.pay.symbol, "SUI");
  assert.equal(buy!.field, "first_buy_quote_id");
  assert.ok(buy!.minOut >= 50_000_000n);
  assert.equal(routed.spentSui, fee + buy!.amountIn, "the gas check weighs the fee and the SUI the swap spends");
  matchText(routedLines(routed)[0]!, /^First buy: 20\.\d+ SUI → 50 USDC$/);

  // 22.9 SUI leaves 19.9 to route once the fee and gas are kept: under the ~20.2 SUI the buy needs.
  const short = await plan({ coins: [sui(22.9), usdc(0)], fee, buy: 50_000_000n, gas, read });
  assert.ok("refusal" in short);
  assert.equal(plain(short.refusal), "No single coin covers $50.00. Most: $49.35 in SUI. Nothing was sent. Add 50 USDC to continue.");

  // Gas is never routed: a wallet short of it is asked for SUI, as before.
  const gasShort = await plan({ coins: [sui(1.5), usdc(500)], fee, buy: 50_000_000n, gas, read });
  assert.deepEqual(gasShort, { refusal: "Add 0.5 SUI to continue.", action: "fund", add: "Add 0.5 SUI" });
});

test("a SUI quote coin pays the fee and first buy with one quote: the first buy’s, or the fee’s alone", async () => {
  const { read, asked } = router();
  const both = planOf(await plan({ coins: [sui(3), usdc(500)], quoteCoin: SUI, fee: 2n * SUI_ATOMS, buy: 50n * SUI_ATOMS, read }));
  assert.equal(both.routes.length, 1);
  assert.equal(both.routes[0]!.leg, "both");
  assert.equal(both.routes[0]!.field, "first_buy_quote_id");
  assert.equal(both.routes[0]!.need, 52n * SUI_ATOMS);
  assert.ok(both.routes[0]!.minOut >= 52n * SUI_ATOMS, "its minimum covers the fee and the first buy");
  assert.deepEqual(Object.keys(launchQuoteFields(both)), ["first_buy_quote_id"]);
  assert.deepEqual({ fee: both.fee, firstBuy: both.firstBuy, spentSui: both.spentSui }, { fee: "routed", firstBuy: "routed", spentSui: 0n });
  matchText(routedLines(both)[0]!, /^Fee \+ first buy: 130\.\d+ USDC → 52 SUI$/);

  const feeOnly = planOf(await plan({ coins: [sui(3), usdc(500)], quoteCoin: SUI, fee: 2n * SUI_ATOMS, buy: 0n, read }));
  assert.deepEqual(feeOnly.routes.map((route) => [route.leg, route.field, route.need]), [["fee", "fee_quote_id", 2n * SUI_ATOMS]]);
  assert.equal(asked.length, 2, "one quote per plan");
});

test("a near miss retries the same coin once exact-in, within two quotes", async () => {
  const { read, asked } = router({ shortBps: 200 });
  const routed = planOf(await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read }));
  assert.equal(asked.length, 2);
  assert.equal(asked[0]!.amount_out !== undefined, true);
  assert.equal(asked[1]!.amount_in, routed.routes[0]!.amountIn.toString());
  assert.ok(routed.routes[0]!.minOut >= 2n * SUI_ATOMS);
});

test("a swap that moves the price over 3%, or by an unknown amount, is refused with its figures", async () => {
  const high = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ impactBps: 450 }).read });
  assert.ok("refusal" in high);
  matchText(high.refusal, /^Paying with USDC moves its price 4\.5%, over the 3% limit\. Nothing was sent\. Add 1 SUI to continue\.$/);
  matchText(high.why ?? "", /^Paying with USDC moves its price 4\.5%, over the 3% limit\. Nothing was sent\.$/);
  const unknown = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ impactBps: null }).read });
  assert.ok("refusal" in unknown);
  matchText(unknown.refusal, /^Paying with USDC has an unknown price impact\./);
  // The router says the coin is short: the figures name what it can spend.
  const refused = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ refuse: "insufficient_balance" }).read });
  assert.ok("refusal" in refused);
  matchText(refused.refusal, /^USDC can spend 60 USDC; the fee needs 5\.0\d USDC\. Nothing was sent\./);
  assert.equal(refused.why, undefined, "it says what the wallet holds");
});

test("a press quotes the reviewed coins again and stops, resumably, when a payment costs over 3% more", async () => {
  const reviewed = planOf(await plan({ coins: [sui(3), usdc(60), deep(100)], fee: 2n * SUI_ATOMS, read: router().read }));
  assert.equal(reviewed.routes[0]!.pay.symbol, "USDC");
  // The SUI that arrived since would pay the fee directly; the press keeps the reviewed swap.
  const same = planOf(await plan({ coins: [sui(10), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ worse: 200n }).read, reviewed }));
  assert.equal(same.routes[0]!.pay.symbol, "USDC");
  const moved = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ worse: 400n }).read, reviewed });
  assert.ok("refusal" in moved);
  assert.equal(moved.action, "review");
  const before = reviewed.routes[0]!.amountIn;
  matchText(moved.refusal, /^The fee now costs 5\.2\d USDC \(you reviewed 5\.0\d USDC\)\. Review again to continue\. Nothing was sent\.$/);
  assert.ok(before > 0n);
  // The reviewed coin left the wallet.
  const gone = await plan({ coins: [sui(3), usdc(0)], fee: 2n * SUI_ATOMS, read: router().read, reviewed });
  assert.deepEqual(plainResult(gone), { refusal: "Your wallet no longer holds the USDC that pays the fee. Review again to continue. Nothing was sent.", action: "review" });
  // A payment reviewed as direct must still be: the first buy's USDC moved out.
  const reviewedBoth = planOf(await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, read: router().read }));
  const spent = await plan({ coins: [sui(3), usdc(20)], fee: 2n * SUI_ATOMS, buy: 50_000_000n, read: router().read, reviewed: reviewedBoth });
  assert.deepEqual(plainResult(spent), { refusal: "Your USDC no longer covers the first buy: 20 USDC of 50 USDC. Review again to continue. Nothing was sent.", action: "review" });
  assert.equal(reviewedDrift(reviewed, reviewed), null);
});

test("the needed coins’ exact balances replace the listing’s, and a coin the listing left out is added", () => {
  const coins = withExactBalances([sui(1), usdc(5)], [{ coin: SUI, atoms: 7n }, { coin: { coinType: DEEP, symbol: "DEEP", decimals: 6 }, atoms: 9n }]);
  assert.deepEqual(coins.map((each) => [each.symbol, each.atoms]), [["SUI", 7n], ["USDC", 5_000_000n], ["DEEP", 9n]]);
});

const ROUTED: LaunchPayPlan = {
  fee: "routed", firstBuy: "routed", spentSui: 0n,
  routes: [
    { leg: "fee", field: "fee_quote_id", pay: USDC, amountIn: 4_100_000n, lands: SUI, need: 2n * SUI_ATOMS, minOut: 2n * SUI_ATOMS, quoteId: "q1.fee_quote_aaaaaaaaaaa", expiresAtMs: NOW + 20_000 },
    { leg: "first_buy", field: "first_buy_quote_id", pay: SUI, amountIn: 25_300_000_000n, lands: { coinType: DEEP, symbol: "DEEP", decimals: 6 }, need: 50_000_000n, minOut: 50_000_000n, quoteId: "q1.buy_quote_aaaaaaaaaaa", expiresAtMs: NOW + 15_000 },
  ],
};

test("each server refusal of a routed step reads as words with figures", () => {
  const words = (code: string, error: Record<string, unknown>) => routedRefusal(code, error, ROUTED)?.message;
  assert.equal(plain(routedLines(ROUTED).join(" · ")), "Fee: 4.1 USDC → 2 SUI · First buy: 25.3 SUI → 50 DEEP");
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "quote_short", need_atoms: "2000000000", min_out_atoms: "1990000000" })!,
    /^The fee swap lands at least 1\.99 SUI; it needs 2 SUI\. Review again to continue\. Nothing was sent\./);
  matchText(words("invalid_request", { field: "first_buy_quote_id", reason: "quote_expired" })!, /^The first buy swap \(25\.3 SUI → 50 DEEP\) quote expired\. Review again/);
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "quote_not_yours" })!, /fee swap \(4\.1 USDC → 2 SUI\) quote belongs to another wallet/);
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "quote_invalid" })!, /couldn’t read the fee swap \(4\.1 USDC → 2 SUI\) quote/);
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "quote_fee_changed" })!, /swap fee changed since the fee swap \(4\.1 USDC → 2 SUI\) quote/);
  matchText(words("invalid_request", { field: "first_buy_quote_id", reason: "quote_coin" })!, /wrong coin; it must land 50 DEEP/);
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "one_quote_for_sui" })!, /one swap \(4\.1 USDC → 2 SUI\)/);
  matchText(words("invalid_request", { field: "first_buy_quote_id", reason: "nothing_to_pay" })!, /no first buy left for the first buy swap \(25\.3 SUI → 50 DEEP\)/);
  matchText(words("invalid_request", { field: "creator", reason: "blast_wallet_only" })!, /^Only your Blast wallet can pay/);
  matchText(words("invalid_request", { field: "fee_quote_id", reason: "plan_already_built" })!, /already prepared to pay the fee \(2 SUI\) another way/);
  matchText(words("invalid_request", { field: "first_buy_quote_id", reason: "wallet_fee_needs_digest" })!, /X account need the first buy \(50 DEEP\) paid directly/);
  assert.ok(routedRefusal("invalid_request", { field: "fee_quote_id", reason: "quote_short" }, ROUTED) instanceof LaunchReviewAgain);
  const gone = routedRefusal("invalid_request", { field: "coin", reason: "not_owned" }, ROUTED);
  assert.ok(gone instanceof LaunchMayExist);
  matchText(gone.message, /may already be launched.*Checking launch progress/);
  matchText(words("insufficient_gas", { payment_coin: USDC_COIN_TYPE, required_atoms: "4100000", available_atoms: "3200000" })!,
    /^The fee swap needs 4\.1 USDC; your wallet has 3\.2 USDC\. Nothing was sent\./);
  matchText(words("insufficient_first_buy", { payment_coin: SUI_COIN_TYPE, required_atoms: "25300000000", available_atoms: null })!,
    /^The first buy swap needs 25\.3 SUI; your SUI couldn’t be read\./);
  // Today's refusals keep today's words: no routed extras, no routed answer.
  assert.equal(routedRefusal("insufficient_gas", { funding: { kind: "gas" } }, ROUTED), null);
  assert.equal(routedRefusal("invalid_request", {}, ROUTED), null);
  assert.equal(routedRefusal("draft_incomplete", {}, ROUTED), null);
  assert.equal(quoteExpired("invalid_request", { reason: "quote_expired" }), true);
  assert.equal(quoteExpired("invalid_request", { reason: "quote_short" }), false);
  // The abort rides on the code line, not in the sentence.
  const abort = { abort_module: "pool", abort_function: "swap", abort_code: "3" };
  assert.equal(dryRunReason(abort), "pool::swap::3");
  assert.equal(dryRunReason({ abort_module: "pool", abort_code: "3" }), undefined);
  assert.equal(dryRunReason({ abort_module: "a b", abort_function: "swap", abort_code: "3" }), undefined);
  assert.equal(refusalMessage("dry_run_failed", abort), "Sui would reject this launch, so nothing was signed. Check your first buy and amounts, then retry.");
  assert.match(new PublicError("Sui would reject this launch.", { code: "dry_run_failed", reason: dryRunReason(abort) }).message, / Code: dry_run_failed\/pool::swap::3\.$/);
  assert.equal(splitDiagnostic(new PublicError("x", { code: "dry_run_failed", reason: "pool::swap::3" }).message).detail, "Code: dry_run_failed/pool::swap::3.");
  // The routed reasons ride on the code line, with the request's reference.
  assert.match(routedRefusal("invalid_request", { field: "fee_quote_id", reason: "quote_short" }, ROUTED, [], "req-7")!.message, /Code: invalid_request\/quote_short\. Reference: req-7\.$/);
  // A payment coin no route names has no known decimals: no raw atoms, no guessed figures.
  matchText(routedRefusal("insufficient_gas", { payment_coin: DEEP, required_atoms: "9", available_atoms: "1" }, { ...ROUTED, routes: [] })!.message,
    /^Your wallet holds too little of the coin that pays the fee swap\. Nothing was sent\./);
});

type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

function memoryStorage(initial: Record<string, string> = {}): Storage & { values: Record<string, string> } {
  const values = { ...initial };
  return { values, getItem: (key) => values[key] ?? null, setItem: (key, value) => { values[key] = value; }, removeItem: (key) => { delete values[key]; } };
}

const missing = { core: { async getTransaction({ digest }: { digest: string }) { throw new TransactionError("notFound", digest); } } } as unknown as ClientWithCoreApi;

function publishInput(fetch: typeof globalThis.fetch, payment: LaunchPaymentRouting, storage: Storage = memoryStorage()) {
  return {
    api: { getAccessToken: async () => "token", fetch }, client: missing, storage, draftId: "draft", version: 3, creator: CREATOR, fee: "wallet" as const,
    payment, sign: async () => assert.fail("nothing is signed"), progress: () => undefined,
  };
}

test("an expired quote is quoted again once, silently; a second expiry or a routed shortfall stops with figures", async () => {
  const bodies: Record<string, unknown>[] = [];
  const refusals = [
    { code: "invalid_request", field: "fee_quote_id", reason: "quote_expired" },
    { code: "invalid_request", field: "fee_quote_id", reason: "quote_expired" },
  ];
  const fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ error: refusals.shift() ?? { code: "insufficient_gas", payment_coin: USDC_COIN_TYPE, required_atoms: "4100000", available_atoms: "100" } }, { status: 400 });
  }) as typeof globalThis.fetch;
  let plans = 0;
  const payment: LaunchPaymentRouting = { async plan(step) {
    assert.equal(step, "publish_coin");
    plans++;
    return { ...ROUTED, routes: ROUTED.routes.map((route) => ({ ...route, quoteId: `${route.quoteId}${plans}` })) };
  } };
  await assert.rejects(publishLaunch(publishInput(fetch, payment)), (error: unknown) => {
    assert.ok(error instanceof LaunchReviewAgain);
    matchText(error.message, /^The fee swap \(4\.1 USDC → 2 SUI\) quote expired\. Review again to continue\. Nothing was sent\./);
    return true;
  });
  assert.equal(plans, 2, "one silent re-quote");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0]!.fee_quote_id, "q1.fee_quote_aaaaaaaaaaa1");
  assert.equal(bodies[1]!.fee_quote_id, "q1.fee_quote_aaaaaaaaaaa2");
  assert.equal(bodies[1]!.first_buy_quote_id, "q1.buy_quote_aaaaaaaaaaa2");
  assert.equal(bodies[0]!.step, "publish_coin");

  // The retry answers a routed shortfall: its figures, in the coin the quote spends.
  refusals.push({ code: "invalid_request", field: "fee_quote_id", reason: "quote_expired" });
  await assert.rejects(publishLaunch(publishInput(fetch, payment)), (error: unknown) => {
    matchText((error as Error).message, /^The fee swap needs 4\.1 USDC; your wallet has 0\.0001 USDC\. Nothing was sent\./);
    return true;
  });
});

test("routed bytes whose quotes expired and never landed are rebuilt, yet still read as unconfirmed until proven dead", async () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const pkg = `0x${"a1".repeat(32)}`;
  const saved = (expires: number) => ({ bytes: toBase64(bytes), digest, package: pkg, corePackage: pkg, routeExpiresAtMs: expires });
  const key = launchProgressKey("draft", CREATOR);
  const storage = memoryStorage({ [key]: JSON.stringify({ version: 3, transactions: { publish_coin: saved(1_000) } }) });
  const fetch = (async () => Response.json({ error: { code: "publish_unavailable" } }, { status: 409 })) as unknown as typeof globalThis.fetch;
  const payment: LaunchPaymentRouting = { plan: async () => ROUTED };
  await assert.rejects(publishLaunch(publishInput(fetch, payment, storage)), /Launching isn’t available right now/);
  assert.deepEqual(JSON.parse(storage.values[key]!).transactions, {}, "the expired step was dropped before it was built again");

  const receipt = (expires: number) => launchReceipt({
    creator: CREATOR, draftId: "draft", version: 3, client: missing,
    storage: memoryStorage({ [key]: JSON.stringify({ version: 3, transactions: { create_launch: saved(expires) } }) }),
  }, { creator: CREATOR });
  // Signed bytes can land after their quotes expire, so progress never reads them as gone.
  assert.deepEqual(await receipt(1_000), { launchId: null, coinPublished: false, unconfirmed: true });
  assert.deepEqual(await receipt(Date.now() + 60_000), { launchId: null, coinPublished: false, unconfirmed: true });
});

const DEEP_COIN: PayCoin = { coinType: DEEP, symbol: "DEEP", decimals: 6 };

test("a coin that pays the fee's swap is not counted again for the first buy's", async () => {
  // 2 SUI of fee from USDC (~5.03), and 25 DEEP of first buy (~5.03 USDC): 12 USDC pays both.
  const both = planOf(await plan({ coins: [sui(2.5), usdc(12), deep(0)], quoteCoin: DEEP_COIN, fee: 2n * SUI_ATOMS, buy: 25_000_000n, read: router().read }));
  assert.deepEqual(both.routes.map((route) => [route.leg, route.pay.symbol]), [["fee", "USDC"], ["first_buy", "USDC"]]);
  assert.ok(both.routes[0]!.amountIn + both.routes[1]!.amountIn <= 12_000_000n);
  // 8 USDC: the fee takes ~5.03, so the ~2.97 left can't pay the first buy, and SUI keeps its gas.
  const short = await plan({ coins: [sui(2.5), usdc(8), deep(0)], quoteCoin: DEEP_COIN, fee: 2n * SUI_ATOMS, buy: 25_000_000n, read: router().read });
  assert.ok("refusal" in short);
  matchText(short.refusal, /^No single coin covers 25 DEEP \(\$5\.00\)\. Most: \$2\.9\d in USDC\. Nothing was sent\. Add 25 DEEP to continue\.$/);
});

test("one coin's failed read is not carried into the next coin's final refusal", async () => {
  const read: TradeQuoteRead = async (request, signal) => {
    if (request.in_coin === USDC_COIN_TYPE) throw new Error("router offline");
    return router({ refuse: "insufficient_balance" }).read(request, signal);
  };
  const refused = await plan({ coins: [sui(3), usdc(60), deep(100)], fee: 2n * SUI_ATOMS, read });
  assert.ok("refusal" in refused);
  assert.equal(refused.action, "fund", "DEEP's answer was final, so the way on is adding funds, not a retry");
});

test("a press whose reviewed coin is refused goes back to review, never to adding funds", async () => {
  const reviewed = planOf(await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router().read }));
  const short = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ refuse: "insufficient_balance" }).read, reviewed });
  assert.ok("refusal" in short);
  assert.equal(short.action, "review");
  matchText(short.refusal, /^USDC can spend 60 USDC; the fee needs 5\.0\d USDC\. Review again to continue\. Nothing was sent\.$/);
  const moved = await plan({ coins: [sui(3), usdc(60)], fee: 2n * SUI_ATOMS, read: router({ impactBps: 450 }).read, reviewed });
  assert.ok("refusal" in moved);
  assert.equal(moved.action, "review");
  matchText(moved.refusal, /over the 3% limit\. Review again to continue\. Nothing was sent\.$/);
  // Only the reviewed coin is asked, never another one that happens to cover it.
  const { read, asked } = router();
  await plan({ coins: [sui(3), usdc(60), deep(1_000)], fee: 2n * SUI_ATOMS, read, reviewed });
  assert.deepEqual(asked.map((request) => request.in_coin), [USDC_COIN_TYPE]);
});
