/*
 * Paying the launch from any coin in the Blast wallet (backend: `fee_quote_id` and
 * `first_buy_quote_id` on `publish_coin` and `create_launch`). The creation fee needs SUI and the
 * first buy needs the draft's quote coin; each is decided on its own. A payment the wallet covers
 * in its own coin is paid directly, as before. A short one is paid by one other wallet coin through
 * a sealed trade quote, sized exact-out so the quote's `min_out` covers the payment. The rules for
 * which coin pays, how much of it may go and the words are `coins/pay-route.ts`'s.
 *
 * Network gas is always the wallet's own SUI: no quote can pay it, so a wallet short of gas is
 * asked for SUI exactly as before.
 *
 * With a SUI quote coin both payments are SUI, and the server takes one quote for both: the first
 * buy's quote (its minimum covers the fee too) when there is a first buy, else the fee's.
 *
 * A launch press re-plans before `publish_coin` and again right before `create_launch` (quotes live
 * 20 s), against the plan the person reviewed: the same coin pays each routed payment, a payment
 * paid directly must still be, and a routed payment may cost at most 3% more than reviewed.
 */
import { BLAST_TRADE_FEE_ESTIMATE_RATE } from "@blast/core/lib/blast-trade-fee.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { QUICK_COMMIT_MAX_IMPACT_BPS } from "@blast/core/modules/social/commit/quote.ts";
import type { LaunchPublishQuoteField } from "@blast/core/web/contracts/launch.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import { atomsValue } from "@blast/core/web/format.ts";

import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "../coins/coin-model";
import {
  amountWithSymbol, canTrade, exactInRetry, exactOutAsk, firstRoute, mostRoutable, nothingCoversText, routeCandidates, routedPaidText,
  routeImpactRefusal, sameCoinType, spendableAtoms, type PayNeed, type RouteAllowance, type RouteAttempt, type RouteCandidate,
} from "../coins/pay-route";
import type { TradeQuoteRead } from "../trade/trade-quotes";
import { tradeSide } from "../trade/trade-ticket";
import { isOffered } from "../trades/trade-quote-view";
import { addFundsText } from "./launch-funding";

/** The slippage each launch quote seals. */
export const LAUNCH_ROUTE_SLIPPAGE_BPS = SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS;
/** What ranking grows a payment by before the router answers: the sealed slippage and Blast's fee (estimate). */
export const LAUNCH_ROUTE_BUFFER_BPS = SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS + BLAST_TRADE_FEE_ESTIMATE_RATE.bps;
/** How much more than reviewed a routed payment may cost when it is quoted again (3%). */
export const REVIEWED_DRIFT_BPS = 300n;
/** At most two quotes per payment: the exact-out ask and one exact-in retry of a near miss. */
const MAX_QUOTES_PER_LEG = 2;
const QUOTE_TIMEOUT_MS = 15_000;

export const SUI_PAY_COIN: PayCoin = Object.freeze({ coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 });

/** A coin as a payment names it. */
export type PayCoin = Readonly<{ coinType: string; symbol: string; decimals: number }>;

/** Which payment a quote pays: the fee, the first buy, or both (a SUI quote coin's one quote). */
export type LaunchLeg = "fee" | "first_buy" | "both";

/** A payment made through a sealed swap: `amountIn` of `pay` lands at least `need` of `lands` (`minOut` ≥ `need`). */
export type RoutedLeg = Readonly<{
  leg: LaunchLeg;
  field: LaunchPublishQuoteField;
  pay: PayCoin;
  amountIn: bigint;
  lands: PayCoin;
  need: bigint;
  minOut: bigint;
  quoteId: string;
  expiresAtMs: number;
}>;

/** How a payment is made: there is none, the wallet pays it in its own coin, or a swap pays it. */
export type LegMode = "none" | "direct" | "routed";

/**
 * The launch's payments. `routes` carries the sealed swaps (none, one or two). `spentSui` is the
 * SUI the launch itself takes from the wallet besides gas: SUI paid directly plus SUI swapped.
 */
export type LaunchPayPlan = Readonly<{ fee: LegMode; firstBuy: LegMode; routes: readonly RoutedLeg[]; spentSui: bigint }>;

/**
 * Why no plan: the words (always with figures), and the way on. `fund` adds funds; `retry` asks
 * again (a quote could not be read); `review` goes back to the figures (a press that moved off
 * what the person reviewed).
 */
export type LaunchPayRefusal = Readonly<{
  refusal: string;
  action: "fund" | "retry" | "review";
  /** `fund`: what to add, "Add 0.57 SUI". A swap may cover the rest, so it can be less than the wallet's whole shortfall. */
  add?: string;
  /** The reason alone, for a screen with hidden balances. Missing when it says what the wallet holds. */
  why?: string;
}>;

export type LaunchPayResult = Readonly<{ plan: LaunchPayPlan }> | LaunchPayRefusal;

/**
 * The review's plan as the launch store keeps it. `base` names the amounts and balances it was
 * planned for (a payment reads it only while they still match); `key` adds the other coins.
 */
export type LaunchPayRoute = Readonly<{ base: string; key: string }> & (
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "ready"; plan: LaunchPayPlan }>
  | Readonly<{ status: "refused" } & LaunchPayRefusal>);

export type LaunchPayInput = Readonly<{
  /** The Blast wallet's coins (`walletCoinViews`), with exact balances where they were read. */
  coins: readonly WalletCoinView[];
  quoteCoin: PayCoin;
  /** The creation fee, in SUI atoms. */
  fee: bigint;
  /** The first buy, in quote coin atoms. */
  buy: bigint;
  /** SUI the wallet keeps for network gas. */
  gas: bigint;
  /** Dollar rates for ranking when the wallet has none for the coin a payment needs. */
  prices?: Readonly<{ quote?: number | null }>;
  read: TradeQuoteRead;
  /** The plan the person reviewed: a launch press pins its coins and holds it to its figures. */
  reviewed?: LaunchPayPlan | null;
  now?: () => number;
  signal?: AbortSignal;
}>;

const BPS = 10_000n;

/** A payment's name inside a sentence, and as a row's label. */
export function legLabel(leg: LaunchLeg): string {
  return leg === "fee" ? "fee" : leg === "first_buy" ? "first buy" : "fee and first buy";
}

export function legTitle(leg: LaunchLeg): string {
  return leg === "fee" ? "Fee" : leg === "first_buy" ? "First buy" : "Fee + first buy";
}

const amountOf = (atoms: bigint, coin: PayCoin) => amountWithSymbol(atoms, coin.decimals, coin.symbol);

/** Both sides of a routed payment: `4.10 USDC → 2 SUI`. */
export function routedLegText(route: RoutedLeg): string {
  return routedPaidText({ atoms: route.amountIn, decimals: route.pay.decimals, symbol: route.pay.symbol }, { atoms: route.need, decimals: route.lands.decimals, symbol: route.lands.symbol });
}

/** The review's and the receipt's line for each swap: `Fee: 4.10 USDC → 2 SUI`. */
export function routedLines(plan: LaunchPayPlan): string[] {
  return plan.routes.map((route) => `${legTitle(route.leg)}: ${routedLegText(route)}`);
}

/** The optional quote ids of a publish body. */
export function launchQuoteFields(plan: LaunchPayPlan | null): Partial<Record<LaunchPublishQuoteField, string>> {
  return Object.fromEntries((plan?.routes ?? []).map((route) => [route.field, route.quoteId]));
}

/** When the plan's first quote expires; null for a plan without one. */
export function planExpiresAtMs(plan: LaunchPayPlan | null): number | null {
  const times = (plan?.routes ?? []).map((route) => route.expiresAtMs);
  return times.length ? Math.min(...times) : null;
}

/**
 * The `spentSui` that `spendableAtoms` takes for a launch: the SUI it pays directly, plus the gas
 * it keeps beyond the 0.02 SUI reserve `spendableAtoms` already keeps. So SUI may route only what
 * is left after the launch's own SUI and the larger of gas and the reserve, as the server weighs it.
 */
export function launchSpentSui(directSui: bigint, gas: bigint): bigint {
  return directSui + (gas > SUI_FEE_RESERVE_ATOMS ? gas - SUI_FEE_RESERVE_ATOMS : 0n);
}

const heldCoin = (coins: readonly WalletCoinView[], coinType: string) => coins.find((coin) => sameCoinType(coin.coinType, coinType)) ?? null;
const withAtoms = (coin: WalletCoinView, atoms: bigint): WalletCoinView => ({ ...coin, atoms, amount: atomsValue(atoms, coin.decimals) ?? 0 });

/**
 * The wallet's coins with the exact balances read for the coins the launch needs (the listing's
 * may be older); a needed coin the listing left out is added with its exact balance.
 */
export function withExactBalances(coins: readonly WalletCoinView[], exact: readonly Readonly<{ coin: PayCoin; atoms: bigint }>[]): WalletCoinView[] {
  let next = [...coins];
  for (const { coin, atoms } of exact) {
    const held = heldCoin(next, coin.coinType);
    next = held ? next.map((candidate) => candidate === held ? withAtoms(candidate, atoms) : candidate)
      : [...next, { key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, name: coin.symbol, decimals: coin.decimals, metadataAvailable: true,
        atoms, amount: atomsValue(atoms, coin.decimals) ?? 0, price: null, value: null, iconUrl: null, round: false, presale: null }];
  }
  return next;
}

/** The coins with `atoms` of a non-SUI coin already promised (SUI is kept through `spentSui`). */
function promised(coins: readonly WalletCoinView[], coinType: string, atoms: bigint): WalletCoinView[] {
  return coins.map((coin) => sameCoinType(coin.coinType, coinType) ? withAtoms(coin, coin.atoms > atoms ? coin.atoms - atoms : 0n) : coin);
}

/** A payment's value in dollars, for ranking only; null without a rate. */
function needUsd(coins: readonly WalletCoinView[], coin: PayCoin, atoms: bigint, fallback: number | null | undefined): number | null {
  const rate = sameCoinType(coin.coinType, USDC_COIN_TYPE) ? 1 : heldCoin(coins, coin.coinType)?.price ?? fallback ?? null;
  if (rate === null || !(rate > 0)) return null;
  return (atomsValue(atoms, coin.decimals) ?? 0) * rate;
}

const addText = (atoms: bigint, coin: PayCoin) => addFundsText(atoms, coin.decimals, coin.symbol);

/** Adding the coin itself is the way out; `why` says what was tried first, and `namesBalance` that it gives a balance away. */
function fundRefusal(add: string, why = "", namesBalance = false): LaunchPayRefusal {
  return { refusal: `${why} ${add} to continue.`.trim(), action: "fund", add, ...(why && !namesBalance && { why }) };
}

const REVIEW_AGAIN = "Review again to continue. Nothing was sent.";

type Leg = Readonly<{
  leg: LaunchLeg;
  field: LaunchPublishQuoteField;
  lands: PayCoin;
  need: bigint;
  /** The coins that may pay, with the other payments' amounts already taken. */
  coins: readonly WalletCoinView[];
  spentSui: bigint;
  /** "Add 0.57 SUI": the needed coin itself. */
  add: string;
  usdFallback: number | null | undefined;
  /** The coin the reviewed plan paid this payment with: only it is quoted. */
  pinned: PayCoin | null;
}>;

type Asked = Readonly<{ quote: SocialTradeQuote }> | Readonly<{ short: bigint | null }> | Readonly<{ failed: "transient" | "unavailable" }>;

async function askQuote(input: LaunchPayInput, coin: WalletCoinView, lands: PayCoin, amount: Pick<SocialTradeQuoteRequest, "amount_in" | "amount_out">, now: () => number): Promise<Asked> {
  const request: SocialTradeQuoteRequest = { in_coin: coin.coinType, out_coin: lands.coinType, side: tradeSide(coin.coinType, lands.coinType), slippage_bps: LAUNCH_ROUTE_SLIPPAGE_BPS, ...amount };
  let answer;
  try {
    const timeout = AbortSignal.timeout(QUOTE_TIMEOUT_MS);
    answer = await input.read(request, input.signal ? AbortSignal.any([timeout, input.signal]) : timeout);
  } catch (error) {
    if (input.signal?.aborted) throw error;
    return { failed: "transient" };
  }
  if (answer.status !== "ok") return { failed: "transient" };
  const quote = answer.quote;
  // The router says the wallet holds less than the swap's input.
  if (quote.offer_refused === "insufficient_balance") return { short: quote.amount_in === null ? null : BigInt(quote.amount_in) };
  if (!isOffered(quote, now()) || quote.offer_refused !== null || quote.unavailable_reason !== null
    || !sameCoinType(quote.in_coin, request.in_coin) || !sameCoinType(quote.out_coin, request.out_coin)
    || quote.side !== request.side || quote.slippage_bps !== request.slippage_bps
    || quote.amount_in === null || quote.amount_out === null || quote.min_out === null
    || !(BigInt(quote.amount_in) > 0n) || !(BigInt(quote.amount_out) > 0n) || !(BigInt(quote.min_out) > 0n)
    || (request.amount_in !== undefined && quote.amount_in !== request.amount_in)) return { failed: "unavailable" };
  return { quote };
}

/** What one coin can spend against what the payment would take of it, in words. */
function canSpendText(coin: WalletCoinView, spendable: bigint, needed: bigint | null, leg: LaunchLeg): string {
  const can = amountWithSymbol(spendable, coin.decimals, coin.symbol);
  const kept = sameCoinType(coin.coinType, SUI_COIN_TYPE) ? " after the launch’s own SUI and gas" : "";
  const asked = needed === null ? "" : `; the ${legLabel(leg)} needs ${amountWithSymbol(needed, coin.decimals, coin.symbol)}`;
  return `${coin.symbol} can spend ${can}${kept}${asked}. Nothing was sent.`;
}

const routeFailedText = (coin: WalletCoinView, leg: LaunchLeg) => `Couldn’t get a swap from ${coin.symbol} for the ${legLabel(leg)}. Nothing was sent.`;

/** One payment through one coin: exact-out, one exact-in retry of a near miss, then the hard checks. */
async function routeLeg(input: LaunchPayInput, leg: Leg, now: () => number): Promise<Readonly<{ ok: RoutedLeg }> | LaunchPayRefusal> {
  const need: PayNeed = { coinType: leg.lands.coinType, symbol: leg.lands.symbol, decimals: leg.lands.decimals, atoms: leg.need, usd: needUsd(leg.coins, leg.lands, leg.need, leg.usdFallback) };
  let candidates: RouteCandidate[];
  if (leg.pinned) {
    const coin = heldCoin(leg.coins, leg.pinned.coinType);
    if (!coin || !canTrade(coin) || coin.atoms <= 0n) return { refusal: `Your wallet no longer holds the ${leg.pinned.symbol} that pays the ${legLabel(leg.leg)}. ${REVIEW_AGAIN}`, action: "review" };
    candidates = [{ coin, estimateAtoms: 0n }];
  } else {
    candidates = routeCandidates(leg.coins, need, LAUNCH_ROUTE_BUFFER_BPS, leg.spentSui);
  }
  if (candidates.length === 0) {
    if (need.usd === null) return fundRefusal(leg.add, `Couldn’t price ${amountOf(leg.need, leg.lands)} in your other coins. Nothing was sent.`);
    const most = mostRoutable(leg.coins, need.coinType, LAUNCH_ROUTE_BUFFER_BPS, leg.spentSui);
    return fundRefusal(leg.add, nothingCoversText(need, most), true);
  }
  let transient = false;
  let namesBalance = false;
  const attempt = async ({ coin }: RouteCandidate, { quotesLeft }: RouteAllowance): Promise<RouteAttempt<RoutedLeg>> => {
    // Only this coin's own failed read makes the refusal a retry; every other exit is final.
    transient = false;
    namesBalance = false;
    const spendable = spendableAtoms(coin, leg.spentSui);
    const overspent = (needed: bigint | null): string => {
      namesBalance = true;
      return canSpendText(coin, spendable, needed, leg.leg);
    };
    const target = exactOutAsk(leg.need, LAUNCH_ROUTE_SLIPPAGE_BPS);
    let asked = await askQuote(input, coin, leg.lands, { amount_out: target.toString() }, now);
    let quotes = 1;
    // A near miss retries the same coin once, exact-in, when the payment still has a quote.
    if ("quote" in asked && BigInt(asked.quote.min_out!) < leg.need && quotesLeft >= 2) {
      const amountIn = exactInRetry(BigInt(asked.quote.amount_in!), target, BigInt(asked.quote.amount_out!));
      if (amountIn > spendable) return { next: overspent(amountIn), quotes };
      asked = await askQuote(input, coin, leg.lands, { amount_in: amountIn.toString() }, now);
      quotes = 2;
    }
    if ("short" in asked) return { next: overspent(asked.short), quotes };
    if ("failed" in asked) {
      transient = asked.failed === "transient";
      return { next: routeFailedText(coin, leg.leg), quotes };
    }
    const quote = asked.quote;
    const amountIn = BigInt(quote.amount_in!);
    const minOut = BigInt(quote.min_out!);
    if (minOut < leg.need) {
      return { next: `Paying with ${coin.symbol} lands at least ${amountOf(minOut, leg.lands)}; the ${legLabel(leg.leg)} needs ${amountOf(leg.need, leg.lands)}. Nothing was sent.`, quotes };
    }
    if (amountIn > spendable) return { next: overspent(amountIn), quotes };
    const impact = routeImpactRefusal(quote.price_impact_bps, QUICK_COMMIT_MAX_IMPACT_BPS, coin.symbol);
    if (impact !== null) return { next: impact, quotes };
    return {
      ok: {
        leg: leg.leg, field: leg.field, pay: { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals }, amountIn,
        lands: leg.lands, need: leg.need, minOut, quoteId: quote.quote_id!, expiresAtMs: quote.expires_at_ms!,
      },
      quotes,
    };
  };
  const result = await firstRoute(candidates, attempt, { maxQuotes: MAX_QUOTES_PER_LEG, now });
  if ("ok" in result) return { ok: result.ok };
  const refusal = result.refusal ?? `Couldn’t get a swap for the ${legLabel(leg.leg)}. Nothing was sent.`;
  if (leg.pinned) return { refusal: `${refusal.replace(/ Nothing was sent\.$/, "")} ${REVIEW_AGAIN}`, action: "review" };
  return transient ? { refusal, action: "retry" } : fundRefusal(leg.add, refusal, namesBalance);
}

/** A payment the reviewed plan paid directly that the wallet no longer covers. */
function noLongerCovers(coin: PayCoin, room: bigint, need: bigint, leg: LaunchLeg): LaunchPayRefusal {
  const have = amountOf(room > 0n ? room : 0n, coin);
  return { refusal: `Your ${coin.symbol} no longer covers the ${legLabel(leg)}: ${have} of ${amountOf(need, coin)}. ${REVIEW_AGAIN}`, action: "review" };
}

/**
 * Holds a re-quoted plan to the reviewed one: the same payments in the same coins, each routed one
 * at most 3% dearer. The refusal states both figures and is resumable.
 */
export function reviewedDrift(fresh: LaunchPayPlan, reviewed: LaunchPayPlan): LaunchPayRefusal | null {
  if (fresh.fee !== reviewed.fee || fresh.firstBuy !== reviewed.firstBuy || fresh.routes.length !== reviewed.routes.length) {
    return { refusal: `How this launch is paid changed since you reviewed it. ${REVIEW_AGAIN}`, action: "review" };
  }
  const reviewedByLeg = new Map(reviewed.routes.map((route) => [route.leg, route]));
  for (const route of fresh.routes) {
    const before = reviewedByLeg.get(route.leg);
    if (!before || !sameCoinType(before.pay.coinType, route.pay.coinType)) {
      return { refusal: `How this launch is paid changed since you reviewed it. ${REVIEW_AGAIN}`, action: "review" };
    }
    if (route.amountIn * BPS > before.amountIn * (BPS + REVIEWED_DRIFT_BPS)) {
      return {
        refusal: `The ${legLabel(route.leg)} now costs ${amountOf(route.amountIn, route.pay)} (you reviewed ${amountOf(before.amountIn, before.pay)}). ${REVIEW_AGAIN}`,
        action: "review",
      };
    }
  }
  return null;
}

const pinOf = (reviewed: LaunchPayPlan | null | undefined, leg: LaunchLeg): PayCoin | null => reviewed?.routes.find((route) => route.leg === leg)?.pay ?? null;

/** A payment's mode: none when there is nothing to pay, the reviewed one on a press, else direct when covered. */
function legMode(amount: bigint, reviewedMode: LegMode | undefined, covered: boolean): LegMode {
  if (amount === 0n) return "none";
  if (reviewedMode) return reviewedMode;
  return covered ? "direct" : "routed";
}

/** A press whose payment appeared or vanished since the review (the amounts changed). */
function changedSinceReview(label: string, mode: LegMode, reviewedMode: LegMode): LaunchPayRefusal | null {
  return (mode === "none") === (reviewedMode === "none") ? null : { refusal: `The ${label} changed since you reviewed it. ${REVIEW_AGAIN}`, action: "review" };
}

/** Which payments a SUI quote coin's one quote pays, and the field it rides on. */
function oneQuoteLeg(fee: bigint, buy: bigint): Readonly<{ leg: LaunchLeg; field: LaunchPublishQuoteField }> {
  if (buy === 0n) return { leg: "fee", field: "fee_quote_id" };
  return { leg: fee > 0n ? "both" : "first_buy", field: "first_buy_quote_id" };
}

const paidAs = (amount: bigint, mode: LegMode): LegMode => (amount > 0n ? mode : "none");

/** A SUI quote coin: the fee and first buy are both SUI, paid directly together or by one quote. */
async function planOneCoin(input: LaunchPayInput, room: bigint, now: () => number): Promise<LaunchPayResult> {
  const { coins, fee, buy, gas, reviewed } = input;
  const need = fee + buy;
  const { leg, field } = oneQuoteLeg(fee, buy);
  const direct = reviewed ? reviewed.routes.length === 0 : room >= need;
  if (need === 0n || direct) {
    if (room < need) return noLongerCovers(SUI_PAY_COIN, room, need, leg);
    return { plan: { fee: paidAs(fee, "direct"), firstBuy: paidAs(buy, "direct"), routes: [], spentSui: need } };
  }
  const routed = await routeLeg(input, {
    leg, field, lands: SUI_PAY_COIN, need, coins, spentSui: launchSpentSui(0n, gas),
    add: addText(need - room, SUI_PAY_COIN), usdFallback: input.prices?.quote, pinned: pinOf(reviewed, leg),
  }, now);
  if ("refusal" in routed) return routed;
  return checked({ fee: paidAs(fee, "routed"), firstBuy: paidAs(buy, "routed"), routes: [routed.ok], spentSui: 0n }, reviewed);
}

/** A non-SUI quote coin: the fee (SUI) and the first buy (the quote coin) are decided on their own. */
async function planTwoCoins(input: LaunchPayInput, room: bigint, now: () => number): Promise<LaunchPayResult> {
  const { coins, quoteCoin, fee, buy, gas, reviewed } = input;
  const quoteHeld = heldCoin(coins, quoteCoin.coinType)?.atoms ?? 0n;
  const feeMode = legMode(fee, reviewed?.fee, room >= fee);
  const buyMode = legMode(buy, reviewed?.firstBuy, quoteHeld >= buy);
  const changed = reviewed ? changedSinceReview("fee", feeMode, reviewed.fee) ?? changedSinceReview("first buy", buyMode, reviewed.firstBuy) : null;
  if (changed) return changed;
  if (feeMode === "direct" && room < fee) return noLongerCovers(SUI_PAY_COIN, room, fee, "fee");
  if (buyMode === "direct" && quoteHeld < buy) return noLongerCovers(quoteCoin, quoteHeld, buy, "first_buy");

  const directSui = feeMode === "direct" ? fee : 0n;
  const spentSui = launchSpentSui(directSui, gas);
  // A first buy paid directly in its coin is not there for the fee's swap.
  let pool: readonly WalletCoinView[] = buyMode === "direct" ? promised(coins, quoteCoin.coinType, buy) : coins;
  const routes: RoutedLeg[] = [];
  if (feeMode === "routed") {
    const routed = await routeLeg(input, {
      leg: "fee", field: "fee_quote_id", lands: SUI_PAY_COIN, need: fee, coins: pool, spentSui,
      add: addText(fee - room, SUI_PAY_COIN), usdFallback: null, pinned: pinOf(reviewed, "fee"),
    }, now);
    if ("refusal" in routed) return routed;
    routes.push(routed.ok);
    // The fee's swap never spends SUI (it lands SUI), so only another coin is promised.
    pool = promised(pool, routed.ok.pay.coinType, routed.ok.amountIn);
  }
  if (buyMode === "routed") {
    const routed = await routeLeg(input, {
      leg: "first_buy", field: "first_buy_quote_id", lands: quoteCoin, need: buy, coins: pool, spentSui,
      add: addText(buy - quoteHeld, quoteCoin), usdFallback: input.prices?.quote, pinned: pinOf(reviewed, "first_buy"),
    }, now);
    if ("refusal" in routed) return routed;
    routes.push(routed.ok);
  }
  const swappedSui = routes.find((route) => route.leg === "first_buy" && sameCoinType(route.pay.coinType, SUI_COIN_TYPE))?.amountIn ?? 0n;
  return checked({ fee: feeMode, firstBuy: buyMode, routes, spentSui: directSui + swappedSui }, reviewed);
}

/**
 * Decides each payment of a launch from a Blast wallet: directly where the wallet's own coin
 * covers it, else through one other coin's sealed quote. With `reviewed`, a launch press: every
 * payment keeps the reviewed mode and coin, and the fresh figures are held to the reviewed ones.
 */
export async function planLaunchPay(input: LaunchPayInput): Promise<LaunchPayResult> {
  const now = input.now ?? Date.now;
  const { coins, fee, buy, gas } = input;
  if (fee < 0n || buy < 0n || gas < 0n) throw new RangeError("negative launch amount");
  const suiAtoms = heldCoin(coins, SUI_COIN_TYPE)?.atoms ?? 0n;
  // Gas is the wallet's own SUI: nothing routes into it.
  if (suiAtoms < gas) return fundRefusal(addText(gas - suiAtoms, SUI_PAY_COIN));
  const room = suiAtoms - gas;
  return sameCoinType(input.quoteCoin.coinType, SUI_COIN_TYPE) ? planOneCoin(input, room, now) : planTwoCoins(input, room, now);
}

function checked(plan: LaunchPayPlan, reviewed: LaunchPayPlan | null | undefined): LaunchPayResult {
  if (!reviewed) return { plan };
  return reviewedDrift(plan, reviewed) ?? { plan };
}
