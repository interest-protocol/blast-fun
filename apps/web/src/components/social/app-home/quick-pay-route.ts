/*
 * Home's ⚡ when the Quick Buy coin is short: which wallet coin pays instead, and how much of it
 * (Jose: "route from any coin to the coin that you need, the quote coin"). The rules are
 * `coins/pay-route.ts`'s; this file applies them to a ⚡'s two kinds of leg.
 *
 * - Exact-out legs land the curve's own quote coin when it is the Quick Buy coin: any wallet coin
 *   may pay, the swap is sized so `min_out` covers the whole Quick Buy amount, and a swap that moves
 *   the price more than QUICK_COMMIT_MAX_IMPACT_BPS (or by an unknown amount) is refused.
 * - Price-sized legs (a pool coin, or a curve whose quote coin is not the Quick Buy coin) may only
 *   pay with the other base coin (SUI for USDC, USDC for SUI), sized by the router's own price for
 *   the Quick Buy amount, exactly as that coin pays today when it is the Quick Buy coin. When only
 *   another coin could pay, the trade sheet opens on it, so the person sees the route first.
 */
import { previewBuy } from "@interest-protocol/blast-sdk/launchpad";
import { minimumOut } from "@blast/core/lib/bps.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { QUICK_COMMIT_MAX_IMPACT_BPS } from "@blast/core/modules/social/commit/quote.ts";
import { SOCIAL_TRADE_BASE_COINS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { atomsText } from "@blast/core/web/format.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import type { Curve } from "#web/components/launchpad/trade/curve-read.ts";
import type { CurveTradeInput } from "#web/components/launchpad/trade/curve-adapter.ts";
import { SUI_FEE_RESERVE_ATOMS, walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { amountWithSymbol, firstRoute, mostRoutable, nothingCoversText, routeCandidates, routedPaidText, routeImpactRefusal, sameCoinType, spendableAtoms, type PayNeed, type RouteAttempt, type RouteCandidate } from "../coins/pay-route";
import type { TradeAction } from "../coins/swap-model";
import type { TradeKit } from "../trade/trade-kit";
import { tradeSide } from "../trade/trade-ticket";
import { isOffered } from "../trades/trade-quote-view";
import { payAtoms, type RowBuy } from "./phone-home-model";
import { homeSlippage, NOT_SENT } from "./quick-buy-model";

export const WALLET_UNREAD = "Couldn’t read your wallet. Nothing was sent.";
const PRICE_UNKNOWN = "Couldn’t price the Quick Buy amount. Nothing was sent.";
const ROUTE_FAILED = "Couldn’t find a swap for this buy. Nothing was sent.";

/** The most a routed leg may land above the Quick Buy amount (1%): a route that overshoots would spend more than asked. */
const OVERSHOOT_BPS = 100n;
const within = (atoms: bigint, want: bigint) => atoms * 10_000n <= want * (10_000n + OVERSHOOT_BPS);

/** Exact-out asks miss `min_out` by rounding; this pad (10 bps) and one atom keep a near miss rare (Fable). */
const NEAR_MISS_PAD_BPS = 10n;

/** The exact-out amount to ask for so that `min_out` still covers `need` after slippage. */
export function exactOutAsk(need: bigint, slippageBps: number): bigint {
  const keep = 10_000n - BigInt(slippageBps);
  const grossed = (need * 10_000n + keep - 1n) / keep;
  return (grossed * (10_000n + NEAR_MISS_PAD_BPS) + 9_999n) / 10_000n + 1n;
}

/** After a near miss, the exact input that should land `ask`, from the miss's own fill. */
export function exactInRetry(amountIn: bigint, ask: bigint, amountOut: bigint): bigint {
  return (amountIn * ask + amountOut - 1n) / amountOut + 1n;
}

/** The coin a ⚡ pays with when it routes, as the curve trade and the receipt name it. */
export type QuickPayCoin = Readonly<{ coinType: string; symbol: string; decimals: number }>;

/** What a short ⚡ does instead of paying the Quick Buy coin. */
export type QuickRoute =
  /** The Quick Buy coin covers after all (the pill's balance was stale): today's path. */
  | Readonly<{ kind: "direct" }>
  /** Pay `atoms` of the other base coin; `quote` is the price that sized it. */
  | Readonly<{ kind: "base"; coin: WalletCoinView; atoms: bigint }>
  /** Only a coin the ⚡ cannot route on its own could pay: open the trade sheet on it. */
  | Readonly<{ kind: "review"; message: string; action: TradeAction }>
  | Readonly<{ kind: "failed"; message: string }>;

type Wallet = Readonly<{ coins: readonly WalletCoinView[]; want: bigint; quick: WalletCoinView | null }>;

/** The wallet as it is now (the pill's balances may be older), and the Quick Buy amount in atoms. */
export async function readQuickWallet(kit: TradeKit, buy: RowBuy): Promise<Wallet | Readonly<{ failed: string }>> {
  const want = payAtoms(buy.amount, buy.pay);
  if (want === null || want <= 0n) return { failed: NOT_SENT };
  const wallet = await kit.wallet().catch(() => null);
  if (!wallet?.coins) return { failed: WALLET_UNREAD };
  const coins = walletCoinViews(wallet);
  return { coins, want, quick: coins.find((coin) => sameCoinType(coin.coinType, SOCIAL_TRADE_BASE_COINS[buy.pay])) ?? null };
}

function otherBase(buy: RowBuy): string {
  return buy.pay === "sui" ? USDC_COIN_TYPE : SUI_COIN_TYPE;
}

/** The Quick Buy amount in dollars, for ranking coins only (amounts come from quotes). */
function quickUsd(buy: RowBuy, wallet: Wallet, routerUsd: number | null): number | null {
  if (buy.pay === "usdc") return Number(wallet.want) / 1e6;
  const price = routerUsd ?? wallet.quick?.price ?? null;
  return price === null ? null : Number(wallet.want) / 1e9 * price;
}

function quickNeed(buy: RowBuy, wallet: Wallet, usd: number | null): PayNeed {
  return { coinType: SOCIAL_TRADE_BASE_COINS[buy.pay], symbol: buy.pill.coin, decimals: buy.pay === "sui" ? 9 : 6, atoms: wallet.want, usd };
}

/**
 * The router's price for the Quick Buy amount in the other base coin: an exact-out quote's input,
 * used only when the answer echoes the pair and its output is within 1% of the amount asked.
 */
async function routerQuickCost(kit: TradeKit, buy: RowBuy, want: bigint): Promise<bigint | null> {
  const baseType = otherBase(buy);
  const quickType = SOCIAL_TRADE_BASE_COINS[buy.pay];
  const request: SocialTradeQuoteRequest = { in_coin: baseType, out_coin: quickType, side: tradeSide(baseType, quickType), amount_out: want.toString(), slippage_bps: homeSlippage(buy.action.slippageBps) };
  const answer = await kit.quote(request).catch(() => null);
  if (answer?.status !== "ok") return null;
  const quote = answer.quote;
  if (quote.unavailable_reason !== null || quote.amount_in === null || quote.amount_out === null || quote.side !== request.side
    || !sameCoinType(quote.in_coin, request.in_coin) || !sameCoinType(quote.out_coin, request.out_coin)) return null;
  const out = BigInt(quote.amount_out);
  const cost = BigInt(quote.amount_in);
  // Within 1% either way of the amount asked, or the price it implies is not this amount's.
  return cost > 0n && out * 10_000n >= want * (10_000n - OVERSHOOT_BPS) && within(out, want) ? cost : null;
}

/** The SUI price the router implies for `want` SUI at `cost` USDC; null for a USDC Quick Buy. */
function routerSuiUsd(buy: RowBuy, want: bigint, cost: bigint | null): number | null {
  return cost === null || buy.pay !== "sui" ? null : Number(cost) / 1e6 / (Number(want) / 1e9);
}

/** What a coin can spend against what a leg needs, in words. */
function shortText(coin: WalletCoinView, needed: bigint): string {
  const can = amountWithSymbol(spendableAtoms(coin), coin.decimals, coin.symbol);
  const reserve = sameCoinType(coin.coinType, SUI_COIN_TYPE) ? ` (${amountWithSymbol(SUI_FEE_RESERVE_ATOMS, 9, "SUI")} stays for gas)` : "";
  return `${coin.symbol} can spend ${can}${reserve}; this buy needs ${amountWithSymbol(needed, coin.decimals, coin.symbol)}. Nothing was sent.`;
}

/**
 * A price-sized ⚡ (a pool coin, or a curve whose quote coin is not the Quick Buy coin): the other
 * base coin pays the router's price for the Quick Buy amount. Any other coin opens `review`.
 */
export async function quickBaseRoute(kit: TradeKit, buy: RowBuy, wallet: Wallet, review: (coin: WalletCoinView, atoms: bigint) => TradeAction): Promise<QuickRoute> {
  if (wallet.quick && wallet.quick.atoms >= wallet.want) return { kind: "direct" };
  const baseType = otherBase(buy);
  const baseSymbol = buy.pay === "sui" ? "USDC" : "SUI";
  // Buying the other base coin itself: paying with it would be a swap into itself.
  if (sameCoinType(buy.action.coin.coin_type, baseType)) {
    return { kind: "failed", message: wallet.quick ? shortText(wallet.quick, wallet.want) : `Not enough ${buy.pill.coin} for ${buy.amount} ${buy.pill.coin}. Nothing was sent.` };
  }
  const base = wallet.coins.find((coin) => sameCoinType(coin.coinType, baseType)) ?? null;
  const cost = await routerQuickCost(kit, buy, wallet.want);
  if (base && cost !== null && cost <= spendableAtoms(base)) return { kind: "base", coin: base, atoms: cost };
  const need = quickNeed(buy, wallet, quickUsd(buy, wallet, routerSuiUsd(buy, wallet.want, cost)));
  if (need.usd === null) return { kind: "failed", message: PRICE_UNKNOWN };
  const other = routeCandidates(wallet.coins, need, homeSlippage(buy.action.slippageBps)).find(({ coin }) => !sameCoinType(coin.coinType, baseType));
  if (other) {
    return { kind: "review", action: review(other.coin, other.estimateAtoms),
      message: `Not enough ${buy.pill.coin} or ${baseSymbol} for ${buy.amount} ${buy.pill.coin}. Review the buy with ${other.coin.symbol}.` };
  }
  if (base && cost !== null) return { kind: "failed", message: shortText(base, cost) };
  return { kind: "failed", message: nothingCoversText(need, mostRoutable(wallet.coins, need.coinType, homeSlippage(buy.action.slippageBps))) };
}

/** A routed curve payment, as the curve trade takes it, and what the receipt says was paid. */
export type QuickCurveRoute = Readonly<{ amount: string; paid: string }> & Pick<CurveTradeInput, "payment" | "minimumOut">;

function quoteMatches(quote: SocialTradeQuote, request: SocialTradeQuoteRequest): boolean {
  return isOffered(quote, Date.now()) && quote.offer_refused === null && quote.unavailable_reason === null
    && quote.side === request.side && quote.slippage_bps === request.slippage_bps
    && normalizeStructTag(quote.in_coin) === normalizeStructTag(request.in_coin)
    && normalizeStructTag(quote.out_coin) === normalizeStructTag(request.out_coin)
    && quote.amount_in !== null && quote.min_out !== null && quote.amount_out !== null && BigInt(quote.amount_out) > 0n
    && (request.amount_in === undefined || quote.amount_in === request.amount_in);
}

/**
 * An exact-out curve ⚡: the curve's quote coin is the Quick Buy coin and the wallet is short of
 * it. Any wallet coin may pay, in the settled order, one coin, at most two quotes in all (a near
 * miss retries the same coin once, exact-in). Each answer must land the whole Quick Buy amount,
 * fit the coin's spendable balance (SUI keeps its gas reserve) and move the price at most 3%.
 */
export async function quickCurveExactOut(kit: TradeKit, buy: RowBuy, wallet: Wallet, launch: Curve["launch"]): Promise<Readonly<{ ok: QuickCurveRoute }> | Readonly<{ failed: string }>> {
  const tolerance = homeSlippage(buy.action.slippageBps);
  const slippage = Math.max(1, Math.floor(tolerance / 2));
  // Ranking needs the amount in dollars; with no wallet price for SUI, the router's price stands in.
  // That one sizing quote only ranks candidates and never sizes a payment, so it sits outside the
  // two-quote budget below.
  const known = quickUsd(buy, wallet, null);
  const need = quickNeed(buy, wallet, known ?? quickUsd(buy, wallet, routerSuiUsd(buy, wallet.want, await routerQuickCost(kit, buy, wallet.want))));
  const quoteType = normalizeStructTag(launch.quoteType);
  const candidates = routeCandidates(wallet.coins, need, slippage);
  if (candidates.length === 0) return { failed: need.usd === null ? PRICE_UNKNOWN : nothingCoversText(need, mostRoutable(wallet.coins, need.coinType, slippage)) };
  let quotes = 0;
  let last = ROUTE_FAILED;
  /** This coin's balance refusal, with its figures, when the server refused the quote for balance. */
  let short: string | null = null;
  const ask = async (coin: WalletCoinView, amount: Readonly<{ amount_in: string } | { amount_out: string }>) => {
    quotes += 1;
    const request: SocialTradeQuoteRequest = { in_coin: coin.coinType, out_coin: quoteType, side: tradeSide(coin.coinType, quoteType), slippage_bps: slippage, ...amount };
    const answer = await kit.quote(request).catch(() => null);
    if (answer?.status === "ok" && answer.quote.offer_refused === "insufficient_balance") {
      short = answer.quote.amount_in === null ? `Not enough ${coin.symbol}. Nothing was sent.` : shortText(coin, BigInt(answer.quote.amount_in));
      return null;
    }
    return answer?.status === "ok" && quoteMatches(answer.quote, request) ? answer.quote : null;
  };
  const attempt = async ({ coin }: RouteCandidate): Promise<RouteAttempt<QuickCurveRoute>> => {
    if (quotes >= 2) return { stop: last };
    short = null;
    const target = exactOutAsk(wallet.want, slippage);
    let quote = await ask(coin, { amount_out: target.toString() });
    if (quote && BigInt(quote.min_out!) < wallet.want && quotes < 2) {
      quote = await ask(coin, { amount_in: exactInRetry(BigInt(quote.amount_in!), target, BigInt(quote.amount_out!)).toString() });
    }
    if (!quote) return { next: (last = short ?? ROUTE_FAILED) };
    const amountIn = BigInt(quote.amount_in!);
    const landed = BigInt(quote.min_out!);
    if (landed < wallet.want) return { next: (last = ROUTE_FAILED) };
    // The curve buys with all of `min_out`: a route that lands much more would spend more than asked.
    if (!within(landed, wallet.want)) {
      return { next: (last = `The swap would land ${amountWithSymbol(landed, need.decimals, need.symbol)} for a ${buy.amount} ${buy.pill.coin} buy. Nothing was sent.`) };
    }
    if (amountIn > spendableAtoms(coin)) return { next: (last = shortText(coin, amountIn)) };
    const impact = routeImpactRefusal(quote.price_impact_bps, QUICK_COMMIT_MAX_IMPACT_BPS, coin.symbol);
    if (impact !== null) return { next: (last = impact) };
    const expected = previewBuy(launch, BigInt(quote.amount_out!)).memeOutNet;
    const minimum = minimumOut(expected, BigInt(tolerance));
    if (minimum <= 0n || previewBuy(launch, landed).memeOutNet < minimum) return { next: (last = NOT_SENT) };
    return { ok: {
      amount: atomsText(amountIn, coin.decimals),
      paid: routedPaidText({ atoms: amountIn, decimals: coin.decimals, symbol: coin.symbol }, { atoms: landed, decimals: need.decimals, symbol: need.symbol }),
      minimumOut: minimum,
      payment: { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, quoteId: quote.quote_id!, quoteAmount: landed.toString(), expiresAtMs: quote.expires_at_ms! },
    } };
  };
  const result = await firstRoute(candidates, attempt, { maxQuotes: 2 });
  return "ok" in result ? { ok: result.ok } : { failed: result.refusal ?? ROUTE_FAILED };
}

/** A Buy the trade sheet opens on `coin` with its estimate, when only that coin could pay. */
export function reviewAction(buy: RowBuy, coin: WalletCoinView, atoms: bigint): TradeAction {
  const { side, coin: bought, slippageBps } = buy.action;
  const text = atomsText(atoms, coin.decimals).replace(/(\.\d{9})\d+$/, "$1");
  // A curve's buy sheet reads `amount` in its own quote coin: never hand it an amount in `coin`.
  const amount = bought.launch_id === undefined && /^\d{1,12}(\.\d{1,9})?$/.test(text) ? { amount: text } : {};
  return { side, coin: bought, payKey: coin.key, ...(slippageBps ? { slippageBps } : {}), ...amount };
}
