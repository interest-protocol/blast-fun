/*
 * Paying from any coin (owner rule: "route from any coin to the coin that you need, the quote coin.
 * It should be a generic rule everywhere"). The pure rules every surface shares: which wallet coin
 * pays when the needed coin is short (and which a ticket opens on), how much of it may go, how big the swap is so the full amount
 * lands, and the words for each answer. Surfaces quote and send with their own trade paths.
 *
 * The rules: SUI first, then USDC, then the largest balance in dollars, ties by coin type. One coin
 * pays one payment, never a sum. SUI never routes below the gas reserve, even when Blast pays the
 * fee. A path with no confirm screen refuses a routed quote that moves the price more than its
 * limit, or whose impact is unknown.
 */
import { ownAmount } from "#web/components/blast-ui/use-shell-prefs.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeQuote, SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import { compareExact, exactAtoms, groupedExact, qtyExact, ZERO_EXACT, type Exact } from "@blast/core/web/exact-amount.ts";

import { amountWith, PUBLIC_BASE_COINS, SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "./coin-model";

/** The coin a payment needs, and how much of it must land. `usd` is that amount in dollars, null without a price. */
export type PayNeed = Readonly<{ coinType: string; symbol: string; decimals: number; atoms: bigint; usd: number | null }>;

/** A wallet coin that may pay for a need, and roughly how much of it the swap takes (the quote decides). */
export type RouteCandidate = Readonly<{ coin: WalletCoinView; estimateAtoms: bigint }>;

const BPS = 10_000n;
const ceilDiv = (n: bigint, d: bigint) => (n + d - 1n) / d;

/** Coin types compared as Sui reads them (`0x2::sui::SUI` is the long form too); false for a malformed type. */
export function sameCoinType(a: string, b: string): boolean {
  try {
    return normalizeStructTag(a) === normalizeStructTag(b);
  } catch {
    return false;
  }
}

/** Whether a quote is for what was asked: the same coins, side, amount and slippage. One for another amount never pays. */
export function answersRequest(quote: SocialTradeQuote, request: SocialTradeQuoteRequest): boolean {
  return sameCoinType(quote.in_coin, request.in_coin) && sameCoinType(quote.out_coin, request.out_coin)
    && quote.side === request.side && quote.slippage_bps === request.slippage_bps
    && (request.amount_in === undefined || quote.amount_in === request.amount_in);
}

/** Known decimals allow a router quote; sale coins retain their trading gate. */
export function canTrade(coin: Pick<WalletCoinView, "presale" | "metadataAvailable">): boolean {
  return coin.metadataAvailable !== false && (coin.presale === null || coin.presale.trading);
}

export type OpenPresale = NonNullable<WalletCoinView["presale"]>;

/**
 * The presale that stands where a coin's market will be: open, not open yet, or over without a pool so far. Nothing
 * quotes such a coin: buying it is that presale's own form (`PresaleForm`), which also says why it cannot be bought.
 */
export function presaleOf(coin: Pick<WalletCoinView, "presale"> | null): OpenPresale | null {
  return coin?.presale && !coin.presale.trading ? coin.presale : null;
}

/** The presale a coin can be bought in now. */
export function openPresaleOf(coin: Pick<WalletCoinView, "presale"> | null): OpenPresale | null {
  return coin?.presale?.inPresale ? coin.presale : null;
}

/**
 * What routing may take of a coin. SUI keeps the gas reserve, even while Blast pays the fee, and
 * `spentSui` (SUI the same transaction already pays directly, e.g. a launch fee) comes off first.
 */
export function spendableAtoms(coin: Pick<WalletCoinView, "coinType" | "atoms">, spentSui = 0n): bigint {
  if (!sameCoinType(coin.coinType, SUI_COIN_TYPE)) return coin.atoms;
  const left = coin.atoms - SUI_FEE_RESERVE_ATOMS - spentSui;
  return left > 0n ? left : 0n;
}

/**
 * `atoms` grown so that losing the route's slippage and fee still leaves `atoms`:
 * ⌈atoms × 10,000 ÷ (10,000 − slippage − fee)⌉.
 */
export function grossUp(atoms: bigint, slippageBps: number, feeBps: number): bigint {
  const bps = slippageBps + feeBps;
  if (!Number.isInteger(slippageBps) || !Number.isInteger(feeBps) || slippageBps < 0 || feeBps < 0 || bps >= 10_000) throw new RangeError("bps out of range");
  return ceilDiv(atoms * BPS, BPS - BigInt(bps));
}

/** A positive finite number as an exact fraction of integers (its shortest round-trip decimal). */
function fraction(value: number): Readonly<{ n: bigint; d: bigint }> | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const [mantissa, exponentText] = value.toExponential().split("e") as [string, string];
  const [whole, fractionDigits = ""] = mantissa.split(".") as [string, string?];
  const exponent = Number(exponentText) - fractionDigits.length;
  const digits = BigInt(whole + fractionDigits);
  return exponent >= 0 ? { n: digits * 10n ** BigInt(exponent), d: 1n } : { n: digits, d: 10n ** BigInt(-exponent) };
}

/** The atoms of a coin worth `usd` at `price` dollars per coin, rounded up and exact; null without a usable price or amount. */
export function payAtoms(usd: number, price: number | null, decimals: number): bigint | null {
  const dollars = fraction(usd);
  const rate = price === null ? null : fraction(price);
  if (!dollars || !rate || !Number.isInteger(decimals) || decimals < 0) return null;
  return ceilDiv(dollars.n * rate.d * 10n ** BigInt(decimals), dollars.d * rate.n);
}

/** The extra an exact-out ask carries over its slippage (bps): the server re-routes the ask exact-in, which can land a little less. */
const EXACT_OUT_DRIFT_BPS = 10n;

/**
 * The `amount_out` to ask so the sealed `min_out` still covers `needAtoms`:
 * ⌈⌈need × 10⁴ ÷ (10⁴ − slippage)⌉ × (10⁴ + 10) ÷ 10⁴⌉ + 1. The server answers an exact-out ask by
 * routing the input it names exact-in, and `min_out` is that second route's output less slippage.
 */
export function exactOutAsk(needAtoms: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new RangeError("bps out of range");
  const covered = ceilDiv(needAtoms * BPS, BPS - BigInt(slippageBps));
  return ceilDiv(covered * (BPS + EXACT_OUT_DRIFT_BPS), BPS) + 1n;
}

/** A near miss's one retry, exact-in: the input scaled so its output reaches the ask, ⌈amountIn × ask ÷ amountOut⌉ + 1. */
export function exactInRetry(amountIn: bigint, ask: bigint, amountOut: bigint): bigint {
  if (amountOut <= 0n) throw new RangeError("amountOut must be positive");
  return ceilDiv(amountIn * ask, amountOut) + 1n;
}

function routeRank(coin: WalletCoinView): number {
  if (sameCoinType(coin.coinType, SUI_COIN_TYPE)) return 0;
  if (sameCoinType(coin.coinType, USDC_COIN_TYPE)) return 1;
  return 2;
}

/**
 * The wallet coins, other than `needType`, that have something to pay with, in the routing order:
 * SUI with a spendable amount above its gas reserve (no price needed), USDC, then priced coins by
 * dollar value, largest first, ties by coin type. Each coin type once (its first holding listed);
 * untradable coins never.
 */
export function payOrder(coins: readonly WalletCoinView[], needType: string): WalletCoinView[] {
  const seen = new Set<string>();
  const order: Readonly<{ coin: WalletCoinView; type: string }>[] = [];
  for (const coin of coins) {
    let type: string;
    try {
      type = normalizeStructTag(coin.coinType);
    } catch {
      continue;
    }
    if (seen.has(type) || sameCoinType(type, needType) || !canTrade(coin) || coin.atoms <= 0n) continue;
    seen.add(type);
    if (spendableAtoms(coin) <= 0n) continue;
    if (routeRank(coin) === 2 && !(coin.price !== null && coin.price > 0)) continue;
    order.push({ coin, type });
  }
  return order
    .sort((a, b) => routeRank(a.coin) - routeRank(b.coin) || (b.coin.value ?? 0) - (a.coin.value ?? 0) || (a.type < b.type ? -1 : 1))
    .map(entry => entry.coin);
}

/**
 * The wallet coins that may pay for `need`, in the order they are tried (`payOrder`). Each needs a
 * fresh price and enough spendable atoms for the estimate grown by `bufferBps` (slippage and
 * fees). Estimates only rank; the quote's own `amount_in` is checked again before anything is sent.
 */
export function routeCandidates(coins: readonly WalletCoinView[], need: PayNeed, bufferBps: number, spentSui = 0n): RouteCandidate[] {
  if (need.usd === null) return [];
  const usd = need.usd;
  const candidates: RouteCandidate[] = [];
  for (const coin of payOrder(coins, need.coinType)) {
    const atoms = payAtoms(usd, coin.price, coin.decimals);
    if (atoms === null) continue;
    const estimateAtoms = grossUp(atoms, bufferBps, 0);
    if (estimateAtoms <= spendableAtoms(coin, spentSui)) candidates.push({ coin, estimateAtoms });
  }
  return candidates;
}

/** The first coin of `payOrder`, or null when no wallet coin can pay. */
export function firstPayCoin(coins: readonly WalletCoinView[], needType: string): WalletCoinView | null {
  return payOrder(coins, needType)[0] ?? null;
}
/**
 * A ticket's default pay coin: `undefined` while it cannot be decided yet (the needed coin's
 * spendable amount or the wallet's coins are still being read), null to pay with the needed coin
 * itself (it has something to spend, or nothing else can pay), else the coin to route from.
 * `needSpendable` is what the ticket may spend of the needed coin, its own reserves already off.
 */
export function defaultPayCoin(needType: string, needSpendable: bigint | null, coins: readonly WalletCoinView[] | null): WalletCoinView | null | undefined {
  if (needSpendable === null) return undefined;
  if (needSpendable > 0n) return null;
  if (coins === null) return undefined;
  return firstPayCoin(coins, needType);
}

/** The first base coin that is not the traded coin (USDC; SUI on a USDC panel): a direct swap's pay coin before the routing rule can apply. */
export function baseSwapCoin(tradedType: string): WalletCoinView {
  return PUBLIC_BASE_COINS.find(coin => !sameCoinType(coin.coinType, tradedType)) ?? PUBLIC_BASE_COINS[0]!;
}

/** The coin a direct swap pays with before the person picks one: the routing order's first wallet coin, else `baseSwapCoin`. */
export function swapPayDefault(coins: readonly WalletCoinView[], tradedType: string): WalletCoinView {
  return firstPayCoin(coins, tradedType) ?? baseSwapCoin(tradedType);
}

/** A wallet coin by its wallet key (`sui`, `usdc`, or a coin type), as Home's ⚡ names it in `TradeAction.payKey`. */
export function payKeyCoin(coins: readonly WalletCoinView[], key: string): WalletCoinView | null {
  return coins.find(coin => coin.key === key) ?? coins.find(coin => sameCoinType(coin.coinType, key)) ?? null;
}


/**
 * The single coin that could route the most dollars toward `needType`, for the refusal's "Most:":
 * what it can spend, less the same `bufferBps` `routeCandidates` grows the need by, floored to
 * cents. So when no coin covers a need, "Most" always reads below it.
 */
export function mostRoutable(coins: readonly WalletCoinView[], needType: string, bufferBps: number, spentSui = 0n): Readonly<{ usd: number; symbol: string }> | null {
  let best: Readonly<{ usd: number; symbol: string }> | null = null;
  for (const coin of coins) {
    if (sameCoinType(coin.coinType, needType) || !canTrade(coin) || coin.price === null || !(coin.price > 0)) continue;
    const gross = (Number(spendableAtoms(coin, spentSui)) / 10 ** coin.decimals) * coin.price;
    const usd = Math.floor(gross * (1 - bufferBps / 10_000) * 100) / 100;
    if (usd > 0 && (best === null || usd > best.usd)) best = { usd, symbol: coin.symbol };
  }
  return best;
}

const dollars = (usd: number) => `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CENT: Exact = { n: 1n, scale: 2 };
const TEN_THOUSANDTH: Exact = { n: 1n, scale: 4 };

/**
 * A coin amount as a confirmation prints it, from its atoms, rounded as `coinQuantity` rounds:
 * `23.54`, `18,400`, `2.1M`, `0.0042`, `<0.0001`. The explorer keeps the exact figures.
 */
function quantityText(atoms: bigint, decimals: number): string {
  const value = exactAtoms(atoms, decimals) ?? ZERO_EXACT;
  if (value.n === 0n || compareExact(value, CENT) >= 0) return qtyExact(value);
  return compareExact(value, TEN_THOUSANDTH) < 0 ? "<0.0001" : groupedExact(value, 4);
}

/** An amount of a coin as a confirmation says it: `23.54 SUI`, `1,212.4 USDC`. */
export function amountWithSymbol(atoms: bigint, decimals: number, symbol: string): string {
  return amountWith(quantityText(atoms, decimals), symbol);
}

type Amount = Readonly<{ atoms: bigint; decimals: number; symbol: string }>;

/** Both sides of a routed payment: `12.4 USDC → 5 SUI`. */
export function routedPaidText(paid: Amount, landed: Amount): string {
  return `${amountWithSymbol(paid.atoms, paid.decimals, paid.symbol)} → ${amountWithSymbol(landed.atoms, landed.decimals, landed.symbol)}`;
}

/**
 * Why a SUI payment falls short when part of the balance stays for gas: what may pay and what
 * stays, e.g. `Not enough SUI: up to 0.98 SUI can pay, 0.02 SUI stays for gas.`
 */
export function reserveShortText(coin: Readonly<{ symbol: string; decimals: number }>, balance: bigint, spendable: bigint): string {
  const kept = balance > spendable ? balance - spendable : 0n;
  return `Not enough ${coin.symbol}: up to ${amountWithSymbol(spendable, coin.decimals, coin.symbol)} can pay, ${amountWithSymbol(kept, coin.decimals, coin.symbol)} stays for gas.`;
}

/** No single coin covers the payment: what it needed, and the most one coin could give. */
export function nothingCoversText(need: PayNeed, most: Readonly<{ usd: number; symbol: string }> | null): string {
  const tail = most ? ` Most: ${ownAmount(dollars(most.usd))} in ${most.symbol}.` : "";
  return `No single coin covers ${neededText(need)}.${tail} Nothing was sent.`;
}

/** `10 SUI ($34.20)`; a dollar coin whose amount prints as its dollars says it once: `$50.00`. */
function neededText(need: PayNeed): string {
  const asked = amountWithSymbol(need.atoms, need.decimals, need.symbol);
  if (need.usd === null) return asked;
  const value = dollars(need.usd);
  const units = Number(need.atoms) / 10 ** need.decimals;
  return sameCoinType(need.coinType, USDC_COIN_TYPE) && dollars(units) === value ? value : `${asked} (${value})`;
}

/** A routed quote's impact as a no-confirm path judges it: null when it may go, else the refusal with its figures. */
export function routeImpactRefusal(impactBps: number | null, maxImpactBps: number, symbol: string): string | null {
  if (impactBps === null) return `Paying with ${symbol} has an unknown price impact. Nothing was sent.`;
  if (impactBps <= maxImpactBps) return null;
  // Two places at most, so an impact just over the limit never reads as the limit itself (3.01%, not 3.0%).
  return `Paying with ${symbol} moves its price ${Number((impactBps / 100).toFixed(2))}%, over the ${maxImpactBps / 100}% limit. Nothing was sent.`;
}

/**
 * Why one candidate could not pay. `next` tries the following coin; `stop` ends the press with its
 * words. `quotes` is how many quotes the try used (default 1): 0 when it stopped before asking, 2
 * when it retried a near miss.
 */
export type RouteAttempt<T> = (Readonly<{ ok: T }> | Readonly<{ next: string }> | Readonly<{ stop: string }>) & Readonly<{ quotes?: number }>;

/** What a try may still spend: quotes and milliseconds. */
export type RouteAllowance = Readonly<{ quotesLeft: number; remainingMs: number }>;

/**
 * Tries the candidates one at a time, in order, until one pays. At most `maxQuotes` quotes and
 * `budgetMs` in all; the last refusal's words explain a press nothing could pay.
 */
export async function firstRoute<T>(
  candidates: readonly RouteCandidate[],
  attempt: (candidate: RouteCandidate, allowance: RouteAllowance) => Promise<RouteAttempt<T>>,
  options: Readonly<{ maxQuotes?: number; budgetMs?: number; now?: () => number }> = {},
): Promise<Readonly<{ ok: T; candidate: RouteCandidate }> | Readonly<{ refusal: string | null }>> {
  const { maxQuotes = 2, budgetMs = 8_000, now = Date.now } = options;
  const started = now();
  let quotes = 0;
  let refusal: string | null = null;
  for (const candidate of candidates) {
    const spent = now() - started;
    if (quotes >= maxQuotes || spent >= budgetMs) break;
    // One at a time: the next coin is worth a quote only once this one is refused.
    const result = await attempt(candidate, { quotesLeft: maxQuotes - quotes, remainingMs: budgetMs - spent });
    quotes += result.quotes ?? 1;
    if ("ok" in result) return { ok: result.ok, candidate };
    if ("stop" in result) return { refusal: result.stop };
    refusal = result.next;
  }
  return { refusal };
}
