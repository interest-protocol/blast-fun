import { parseAtoms } from "#web/components/social/trade/trade-ticket.ts";
import { commitOffLine } from "@blast/core/web/contracts/commit.ts";
import { atomsText, atomsValue } from "@blast/core/web/format.ts";
import { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import { commitAmounts, commitRefusal, type CommitInput, type CommitSale } from "@blast/core/modules/social/commit/quote.ts";

import { PUBLIC_BASE_COINS, type WalletCoinView } from "../coins/coin-model";
import { answersRequest, exactInRetry, exactOutAsk, routeImpactRefusal, sameCoinType } from "../coins/pay-route";
import type { TradeQuoteRequester } from "../trades/trades-client.ts";
import { tradeSide } from "../trade/trade-ticket.ts";
import { isOffered } from "../trades/trade-quote-view";
import { commitErrorText } from "./commit-input";
import type { CommitBlastInput } from "./CommitPanel";
import { COMMIT_COIN_TYPES, commitQuoteUsd } from "./commit-view";

/** The coin a sale is paid in: all that is known of it before the sale itself is read. */
export type SaleQuote = Pick<CommitSale, "quoteCoin" | "quoteType" | "quoteDecimals">;

export function saleQuoteCoin(sale: SaleQuote, coins: readonly WalletCoinView[] = []): WalletCoinView {
  const coinType = sale.quoteType ?? COMMIT_COIN_TYPES[sale.quoteCoin];
  const held = coins.find((coin) => coin.coinType === coinType);
  const base = PUBLIC_BASE_COINS.find((coin) => coin.coinType === coinType);
  return { ...PUBLIC_BASE_COINS[0]!, ...base, ...held, key: held?.key ?? base?.key ?? coinType, coinType, symbol: sale.quoteCoin, name: sale.quoteCoin === "TSUI" ? "Test SUI" : held?.name ?? base?.name ?? sale.quoteCoin,
    decimals: sale.quoteDecimals ?? base?.decimals ?? 0, price: held?.price ?? base?.price ?? null, metadataAvailable: true, presale: null };
}

/** True when paying with `coin` swaps it into the sale's quote coin first; one coin pays for one purchase. */
export function routedPayment(sale: SaleQuote, coin: WalletCoinView): boolean {
  return !sameCoinType(coin.coinType, saleQuoteCoin(sale).coinType);
}

/** The symbol a purchase pays in: the sale's own name for its quote coin, else the chosen coin's. */
export function payWithOf(sale: CommitSale, coin: WalletCoinView): string {
  return routedPayment(sale, coin) ? coin.symbol : sale.quoteCoin;
}

/** The commitment is the guaranteed output, never the spot-price estimate. */
export function fundedPaymentInput(input: CommitInput, atoms: string | null, decimals: number): CommitInput {
  const amount = atoms === null ? 0n : BigInt(atoms);
  return { ...input, sale: { ...input.sale, quoteDecimals: decimals }, payWith: input.sale.quoteCoin, viewer: { ...input.viewer, quoteCoin: input.sale.quoteCoin, quoteUsd: commitQuoteUsd(input.sale, input.viewer), quoteBalance: atomsValue(amount, decimals) ?? 0 }, typed: atomsText(amount, decimals) };
}

/** The swap that pays `atoms` of `coin` into the sale; null without an amount. */
export function paymentRequest(coin: WalletCoinView, quoteCoin: WalletCoinView, atoms: bigint | null): SocialTradeQuoteRequest | null {
  if (atoms === null || atoms <= 0n) return null;
  return { in_coin: coin.coinType, out_coin: quoteCoin.coinType, side: tradeSide(coin.coinType, quoteCoin.coinType), amount_in: atoms.toString(), slippage_bps: SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS };
}

function matchesPayment(input: CommitInput, coin: WalletCoinView, quote: SocialTradeQuote, nowMs: number): boolean {
  const request = paymentRequest(coin, saleQuoteCoin(input.sale), parseAtoms(input.typed, coin.decimals));
  return request !== null && answersRequest(quote, request) && isOffered(quote, nowMs)
    && quote.unavailable_reason === null && quote.offer_refused === null && quote.min_out !== null && BigInt(quote.min_out) > 0n;
}

export function paymentPreview(input: CommitInput, coin: WalletCoinView, quote: SocialTradeQuote | null, nowMs: number): CommitInput {
  if (!routedPayment(input.sale, coin)) return input;
  return fundedPaymentInput(input, quote && matchesPayment(input, coin, quote, nowMs) ? quote.min_out : null, saleQuoteCoin(input.sale).decimals);
}

/**
 * Why a payment was refused: the swap route (no pool, impact, a failed or
 * changed quote), the paying coin's balance, or the sale's own rules (closed,
 * the minimum, the cap, the allowlist). Another coin can fix the first two,
 * never the last.
 */
export type PaymentRefusal = Readonly<{ refusal: string; kind: "route" | "balance" | "sale" }>;

/** `quote` is the swap quote the order seals, or null when the sale's own coin pays. */
export type PreparedPayment = Readonly<{ input: CommitInput; order: CommitBlastInput; quote: SocialTradeQuote | null }> | PaymentRefusal;

function saleRefusal(input: CommitInput): PaymentRefusal | null {
  const refusal = commitRefusal(input);
  if (refusal === null) return null;
  const text = refusal === "blocked" ? commitOffLine(input.blockers) : commitErrorText(refusal, input);
  return { refusal: text, kind: refusal === "insufficient" ? "balance" : "sale" };
}

const routeRefusal = (refusal: string): PaymentRefusal => ({ refusal, kind: "route" });
const SWAP_UNAVAILABLE = () => routeRefusal(commitOffLine(["swap_unavailable"]));

/** The quote request's own limit; a caller with a tighter budget passes its own signal too. */
const QUOTE_TIMEOUT_MS = 15_000;

/** One swap quote from `coin` into the sale's coin, exactly `amount_in` in or about `amount_out` out. An answer to anything else never pays. */
async function askQuote(read: TradeQuoteRequester, input: CommitInput, coin: WalletCoinView, amount: Pick<SocialTradeQuoteRequest, "amount_in" | "amount_out">, signal?: AbortSignal): Promise<SocialTradeQuote | PaymentRefusal> {
  const outType = saleQuoteCoin(input.sale).coinType;
  const request: SocialTradeQuoteRequest = { in_coin: coin.coinType, out_coin: outType, side: tradeSide(coin.coinType, outType), ...amount, slippage_bps: SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS };
  try {
    const timeout = AbortSignal.timeout(QUOTE_TIMEOUT_MS);
    const result = await read(request, signal ? AbortSignal.any([timeout, signal]) : timeout);
    return result.status === "ok" && answersRequest(result.body, request) ? result.body : SWAP_UNAVAILABLE();
  } catch {
    return routeRefusal("Couldn’t get a swap quote. Try again.");
  }
}

async function routedPaymentQuote(input: CommitInput, coin: WalletCoinView, read: TradeQuoteRequester, now: () => number, shown: SocialTradeQuote | null): Promise<SocialTradeQuote | PaymentRefusal> {
  const atoms = parseAtoms(input.typed, coin.decimals);
  if (atoms === null || atoms <= 0n) return SWAP_UNAVAILABLE();
  if (atoms > coin.atoms) return { refusal: "Not enough to cover it", kind: "balance" };
  const quote = shown ?? await askQuote(read, input, coin, { amount_in: atoms.toString() });
  if ("refusal" in quote) return quote;
  if (!matchesPayment(input, coin, quote, now())) return SWAP_UNAVAILABLE();
  return quote;
}

function paymentOrder(input: CommitInput, coin: WalletCoinView, funded: CommitInput, quote: SocialTradeQuote | null): CommitBlastInput {
  const amounts = commitAmounts(funded);
  return { payWith: funded.sale.quoteCoin, pay: quote ? Number(input.typed) : amounts.pay, quote: amounts.quote, usd: amounts.usd, why: funded.why.trim(),
    ...(quote ? { swapQuoteId: quote.quote_id!, quoteAtoms: quote.min_out!, paymentSymbol: coin.symbol, paymentAtoms: quote.amount_in!, paymentDecimals: coin.decimals } : {}) };
}

/**
 * All compact controls prepare the same sealed swap quote for the existing
 * commit flow. `coin` is the wallet coin the person pays with; when it is not
 * the sale's quote coin, the purchase swaps it in the same transaction.
 */
export async function prepareCommitPayment(input: CommitInput, coin: WalletCoinView, read: TradeQuoteRequester, now: () => number, shown: SocialTradeQuote | null = null): Promise<PreparedPayment> {
  let current = { ...input, nowMs: now() };
  const routed = routedPayment(current.sale, coin);
  if (!routed && shown !== null) return SWAP_UNAVAILABLE();
  const initialRefusal = commitRefusal(current);
  // Before the quote a routed amount is in the pay coin, so the sale's own
  // bounds (and, for a quote coin with no dollar rate, its size) wait for the
  // funded commitment, which is judged again below.
  const pending = ["min", "cap", "insufficient"].includes(initialRefusal ?? "") || (initialRefusal === "empty" && Number(current.typed) > 0);
  if (initialRefusal !== null && (!routed || !pending)) return saleRefusal(current)!;
  let quote: SocialTradeQuote | null = null;
  if (routed) {
    const result = await routedPaymentQuote(current, coin, read, now, shown);
    if ("refusal" in result) return result;
    quote = result;
    current = { ...paymentPreview(current, coin, quote, now()), nowMs: now() };
  }
  const refusal = saleRefusal(current);
  if (refusal !== null) return refusal;
  return { input: current, order: paymentOrder(input, coin, current, quote), quote };
}

/** A landing payment's answer, with the quotes it used (one, or two after a near miss). */
export type LandedPayment = (Readonly<{ input: CommitInput; order: CommitBlastInput; quote: SocialTradeQuote }> | PaymentRefusal) & Readonly<{ quotes: number }>;

/** A quote checked for landing: good to go, a refusal, or a near miss (`min_out` under the need). */
function landingCheck(quote: SocialTradeQuote | PaymentRefusal, coin: WalletCoinView, need: bigint, maxImpactBps: number, nowMs: number): SocialTradeQuote | PaymentRefusal | "short" {
  if ("refusal" in quote) return quote;
  // The router says the wallet holds less than the swap's input: another coin may still pay.
  if (quote.offer_refused === "insufficient_balance") return { refusal: "Not enough to cover it", kind: "balance" };
  if (!isOffered(quote, nowMs) || quote.unavailable_reason !== null || quote.offer_refused !== null ||
    !(BigInt(quote.amount_in ?? "0") > 0n) || !(BigInt(quote.amount_out ?? "0") > 0n) || !(BigInt(quote.min_out ?? "0") > 0n)) return SWAP_UNAVAILABLE();
  if (BigInt(quote.amount_in!) > coin.atoms) return { refusal: "Not enough to cover it", kind: "balance" };
  const impact = routeImpactRefusal(quote.price_impact_bps, maxImpactBps, coin.symbol);
  if (impact !== null) return routeRefusal(impact);
  return BigInt(quote.min_out!) < need ? "short" : quote;
}

/**
 * A routed payment with no confirm screen that must land `need` atoms of the
 * sale's coin (a held blast). It asks exact-out (`exactOutAsk`: the server
 * re-routes that input exact-in, so the ask carries a little over the
 * slippage), then holds the quote to the hard checks: its input fits what
 * `coin` can spend (`coin.atoms`), its impact is within `maxImpactBps`
 * (unknown refuses), and its sealed `min_out` covers `need`. A near miss
 * retries the same coin once, exact-in (`exactInRetry`), when `quotesLeft`
 * allows it. The commitment is the quote's `min_out`; the input, its
 * `amount_in`.
 */
export async function prepareLandingPayment(
  input: CommitInput,
  coin: WalletCoinView,
  need: bigint,
  read: TradeQuoteRequester,
  now: () => number,
  limits: Readonly<{ maxImpactBps: number; quotesLeft: number; signal?: AbortSignal }>,
): Promise<LandedPayment> {
  // Only another coin lands through a swap; the sale's own coin pays directly (`prepareCommitPayment`).
  if (!routedPayment(input.sale, coin)) return { ...SWAP_UNAVAILABLE(), quotes: 0 };
  const current = { ...input, nowMs: now() };
  const initialRefusal = commitRefusal(current);
  // Before the quote the amount is in the pay coin: the sale's bounds wait for the funded commitment.
  if (initialRefusal !== null && !["min", "cap", "insufficient", "empty"].includes(initialRefusal)) return { ...saleRefusal(current)!, quotes: 0 };
  const ask = exactOutAsk(need, SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS);
  let quote = await askQuote(read, current, coin, { amount_out: ask.toString() }, limits.signal);
  let quotes = 1;
  let checked = landingCheck(quote, coin, need, limits.maxImpactBps, now());
  if (checked === "short" && limits.quotesLeft > quotes && !("refusal" in quote)) {
    const amountIn = exactInRetry(BigInt(quote.amount_in!), ask, BigInt(quote.amount_out!));
    if (amountIn > coin.atoms) return { refusal: "Not enough to cover it", kind: "balance", quotes };
    quote = await askQuote(read, current, coin, { amount_in: amountIn.toString() }, limits.signal);
    quotes += 1;
    checked = landingCheck(quote, coin, need, limits.maxImpactBps, now());
  }
  if (checked === "short") return { refusal: `Paying with ${coin.symbol} wouldn’t land the full amount. Nothing was sent.`, kind: "route", quotes };
  if ("refusal" in checked) return { ...checked, quotes };
  const paying = { ...current, typed: atomsText(BigInt(checked.amount_in!), coin.decimals) };
  const funded = { ...paymentPreview(paying, coin, checked, now()), nowMs: now() };
  const refusal = saleRefusal(funded);
  if (refusal !== null) return { ...refusal, quotes };
  return { input: funded, order: paymentOrder(paying, coin, funded, checked), quote: checked, quotes };
}
