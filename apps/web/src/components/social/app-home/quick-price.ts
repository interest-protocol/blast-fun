import { bcs } from "@mysten/sui/bcs";
import { normalizeStructTag } from "@mysten/sui/utils";
import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";

import { minimumOut } from "@blast/core/lib/bps.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { SOCIAL_TRADE_BASE_COINS, type SocialTradeQuote, type SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { noteOwnTrade } from "#web/components/launchpad/chart/chart-live-price.ts";
import { completedTradeIn, type CompletedTrade } from "#web/components/launchpad/trade/completed-trade.ts";
import { readCurve, type Curve } from "#web/components/launchpad/trade/curve-read.ts";
import { reportCompletedBuy } from "#web/components/launchpad/trade/outcomes.ts";
import { commitSignedOutcome, reportVerifiedOutcome } from "#web/modules/launchpad-telemetry/client.ts";

import { amountWithSymbol, sameCoinType } from "../coins/pay-route.ts";
import type { BatchAsk, Landed } from "../trade/batch-send.ts";
import type { TradeKit } from "../trade/trade-kit.ts";
import type { PressEnd, PricedPress } from "../trade/trade-rounds.ts";
import { tradeSide } from "../trade/trade-ticket.ts";
import { isOffered, sealRefusalLine } from "../trades/trade-quote-view.ts";
import type { QuickPay } from "./app-home-model.ts";
import type { RowBuy } from "./phone-home-model.ts";
import type { SellJob } from "./portfolio/use-portfolio-sales.tsx";
import { homeSlippage, NOT_SENT, swapQuoteRequest } from "./quick-buy-model.ts";
import { quickBaseRoute, quickCurveExactOut, readQuickWallet, reviewAction } from "./quick-pay-route.ts";

/**
 * A one-tap trade priced at its press: what the server may build, and the least the trader takes. A pool trade is the
 * quote service's own sealed offer. A trade on a curve is priced here, from the curve itself.
 */

/** The chain a coin's curve trades on; null while curve trading is off here. */
type Chain = SigningChainConfig | null;
type Payment = Readonly<{ coinType: string; symbol: string; decimals: number; atoms: bigint }>;

/** The press ends here, without a price. */
class NotPriced extends Error {
  readonly end: PressEnd;
  constructor(end: PressEnd) {
    super("No price.");
    this.end = end;
  }
}
const stop = (message: string) => new NotPriced({ kind: "failed", message });

/** Nothing was sent yet, so whatever goes wrong here is safe to try again. */
async function priced(price: () => Promise<PricedPress>): Promise<PricedPress | Readonly<{ end: PressEnd }>> {
  try {
    return await price();
  } catch (error) {
    return { end: error instanceof NotPriced ? error.end : { kind: "failed", message: NOT_SENT } };
  }
}

export function priceBuy(kit: TradeKit, buy: RowBuy, chain: Chain) {
  return priced(() => {
    if (buy.route === "swap") return poolBuy(kit, buy);
    if (buy.route === "curve") return curveBuy(kit, buy, chain);
    throw new NotPriced({ kind: "fallback" });
  });
}

export function priceSale(kit: TradeKit, job: SellJob, chain: Chain) {
  return priced(() => job.launchId ? curveSale(kit, job, job.launchId, chain) : poolSale(kit, job));
}

/** An offer for exactly this trade, or the reason there is none. */
async function offer(kit: TradeKit, request: SocialTradeQuoteRequest, symbol: string): Promise<SocialTradeQuote & Readonly<{ quote_id: string; amount_in: string; amount_out: string; min_out: string }>> {
  const answer = await kit.quote(request);
  if (answer.status !== "ok") throw stop(NOT_SENT);
  const { quote } = answer;
  const refused = sealRefusalLine(quote, symbol);
  if (refused) throw stop(refused);
  const { quote_id, amount_in, amount_out, min_out } = quote;
  const asAsked = isOffered(quote, Date.now()) && !quote.offer_refused && quote.side === request.side
    && amount_in === request.amount_in && quote.slippage_bps === request.slippage_bps
    && sameCoinType(quote.in_coin, request.in_coin) && sameCoinType(quote.out_coin, request.out_coin);
  if (!asAsked || quote_id === null || amount_in === null || amount_out === null || min_out === null) throw stop(NOT_SENT);
  return { ...quote, quote_id, amount_in, amount_out, min_out };
}

/** A pool trade, just as it was offered. */
async function poolAsk(kit: TradeKit, coinType: string, request: SocialTradeQuoteRequest, symbol: string): Promise<BatchAsk> {
  const { quote_id, amount_in, min_out } = await offer(kit, request, symbol);
  return { trade: { kind: "quote", coin_type: coinType, quote_id }, inCoin: request.in_coin, amountIn: BigInt(amount_in), outCoin: request.out_coin, minOut: BigInt(min_out) };
}

/** The Quick Buy amount in the Quick Buy coin. */
function quickPayment(buy: RowBuy): Payment {
  const quick = swapQuoteRequest(buy);
  if (!quick?.amount_in) throw stop(NOT_SENT);
  return { coinType: quick.in_coin, symbol: buy.pill.coin, decimals: buy.pay === "sui" ? 9 : 6, atoms: BigInt(quick.amount_in) };
}

const spent = ({ atoms, decimals, symbol }: Payment) => amountWithSymbol(atoms, decimals, symbol);

/** What pays when the Quick Buy coin may be short: that coin after all, or the other base coin at the router's price for the same amount. */
async function shortPayment(kit: TradeKit, buy: RowBuy, wallet: Exclude<Awaited<ReturnType<typeof readQuickWallet>>, { failed: string }>): Promise<Readonly<{ payment: Payment; other: boolean }>> {
  const plan = await quickBaseRoute(kit, buy, wallet, (coin, atoms) => reviewAction(buy, coin, atoms));
  if (plan.kind === "failed" || plan.kind === "review") throw new NotPriced(plan);
  if (plan.kind === "direct") return { payment: quickPayment(buy), other: false };
  const { coinType, symbol, decimals } = plan.coin;
  return { payment: { coinType, symbol, decimals, atoms: plan.atoms }, other: true };
}

async function quickWallet(kit: TradeKit, buy: RowBuy) {
  const wallet = await readQuickWallet(kit, buy);
  if ("failed" in wallet) throw stop(wallet.failed);
  return wallet;
}

async function poolBuy(kit: TradeKit, buy: RowBuy): Promise<PricedPress> {
  const { payment, other } = buy.pill.routes ? await shortPayment(kit, buy, await quickWallet(kit, buy)) : { payment: quickPayment(buy), other: false };
  const coinType = buy.action.coin.coin_type;
  const ask = await poolAsk(kit, coinType, {
    in_coin: payment.coinType, out_coin: coinType, side: tradeSide(payment.coinType, coinType),
    amount_in: payment.atoms.toString(), slippage_bps: homeSlippage(buy.action.slippageBps),
  }, payment.symbol);
  return { ask, ...(other ? { paid: spent(payment) } : {}) };
}

async function poolSale(kit: TradeKit, { coin, payout, atoms, slippageBps }: SellJob): Promise<PricedPress> {
  const outCoin = SOCIAL_TRADE_BASE_COINS[payout];
  const ask = await poolAsk(kit, coin.coin_type, { in_coin: coin.coin_type, out_coin: outCoin, side: "sell", amount_in: atoms.toString(), slippage_bps: homeSlippage(slippageBps) }, coin.symbol);
  return { ask, landed: (transaction) => received(swapped(transaction, coin.coin_type, outCoin), payout) };
}

/** What a sale brought in, as short as a balance: `1.2 USDC`. */
function received(atoms: bigint | undefined, coin: QuickPay): Readonly<{ received?: string }> {
  return atoms === undefined ? {} : { received: `${headerToken(atoms.toString(), coin === "sui" ? 9 : 6)} ${coin.toUpperCase()}` };
}

/** The router's receipt of one swap: `router::ConfirmSwapEventV3`, in Move field order. */
const swapReceipt = bcs.struct("ConfirmSwapEventV3", {
  quote_id: bcs.string(), from: bcs.string(), target: bcs.string(),
  quote_amount_in: bcs.u64(), quote_amount_out: bcs.u64(), slippage: bcs.u64(),
  amount_in: bcs.u64(), amount_out: bcs.u64(), amount_out_limit: bcs.u64(),
  fee_amount: bcs.u64(), fee_rate: bcs.u32(), fee_recipient: bcs.Address,
});

/** What the swap of one coin into another brought in: many sales of a round are paid at once, but each has its own receipt. */
function swapped({ events }: Landed, from: string, into: string): bigint | undefined {
  for (const event of events) {
    if (!event.eventType.endsWith("::router::ConfirmSwapEventV3")) continue;
    try {
      const receipt = swapReceipt.parse(event.bcs);
      if (sameCoinType(receipt.from, from) && sameCoinType(receipt.target, into)) return BigInt(receipt.amount_out);
    } catch { /* A newer receipt: the words go without the amount. */ }
  }
  return undefined;
}

type Launch = Curve["launch"];
type LiveCurve = Readonly<{
  curve: Curve;
  /** The curve's own word on a trade that landed. Its chart and every other panel of the coin hear of it too. */
  settled: (transaction: Landed) => CompletedTrade | null;
  /** A buy is measured by its transaction: this browser says it is its own before it goes out, and that it landed. */
  measured: Required<Pick<PricedPress, "signed">> & Readonly<{ bought: (digest: string) => void }>;
}>;

const tooSmall = (side: "buy" | "sell") => stop(`Amount too small to ${side}.`);

/** What the curve gives for an amount, in the coin that comes out. One it rounds to nothing is no trade. */
function given(launch: Launch, side: "buy" | "sell", atoms: bigint): bigint {
  try {
    return side === "buy" ? previewBuy(launch, atoms).memeOutNet : previewSell(launch, atoms, launch.sellBurnBps).quoteOutNet;
  } catch (error) {
    throw error instanceof RangeError ? tooSmall(side) : error;
  }
}

/** The coin's curve as it trades now. */
async function liveCurve(kit: TradeKit, launchId: string, coinType: string, chain: Chain): Promise<LiveCurve> {
  const deps = chain && await kit.batch();
  if (!deps) throw new NotPriced({ kind: "fallback" });
  if ("refused" in deps) throw stop(deps.refused);
  const deployment = defineBlastDeployment(chain.manifest);
  const read = await readCurve(deps.client(), deployment, launchId, Date.now());
  if (read.status !== "ok") throw stop(read.message);
  const { lifecycle, memeType } = read.curve.launch;
  if (!sameCoinType(memeType, coinType)) throw stop(NOT_SENT);
  if (lifecycle !== "Live") throw stop(lifecycle === "OpeningRound" ? "Its opening round is still running." : "It is moving from its curve to a pool. Try again in a moment.");
  const outcome = (txDigest: string) => ({ kind: "buy", launchId, txDigest }) as const;
  return {
    curve: read.curve,
    settled: (transaction) => {
      if (transaction.checkpoint != null) noteOwnTrade(launchId, Number(transaction.checkpoint));
      return completedTradeIn(transaction, deployment, memeType);
    },
    measured: {
      signed: (digest) => commitSignedOutcome(outcome(digest)),
      bought: (digest) => reportCompletedBuy({ outcome: outcome(digest), accessToken: deps.api.getAccessToken, report: reportVerifiedOutcome }),
    },
  };
}

async function curveBuy(kit: TradeKit, buy: RowBuy, chain: Chain): Promise<PricedPress> {
  const { launch_id, coin_type } = buy.action.coin;
  if (!launch_id) throw new NotPriced({ kind: "fallback" });
  const { curve: { launch, quote }, settled, measured } = await liveCurve(kit, launch_id, coin_type, chain);
  const tolerance = homeSlippage(buy.action.slippageBps);
  const trade = { kind: "curve_buy", coin_type, launch_id } as const;

  const signed = measured.signed;
  const landed = (transaction: Landed) => {
    const bought = settled(transaction);
    if (bought?.kind === "Bought") measured.bought(transaction.digest);
    return bought;
  };
  /** Pays the curve in its own coin. A buy that fills the curve gets the rest back, and says what it really paid. */
  const direct = (payment: Payment, paid?: string): PricedPress => {
    const minOut = minimumOut(given(launch, "buy", payment.atoms), BigInt(tolerance));
    if (minOut <= 0n) throw tooSmall("buy");
    return {
      ask: { trade: { ...trade, amount: payment.atoms.toString(), min_out: minOut.toString() }, inCoin: launch.quoteType, amountIn: payment.atoms, outCoin: coin_type, minOut },
      ...(paid ? { paid } : {}),
      signed,
      landed: (transaction) => {
        const bought = landed(transaction);
        return bought?.kind === "Bought" && bought.quoteRefund > 0n ? { paid: amountWithSymbol(bought.quoteIn, quote.decimals, quote.symbol) } : {};
      },
    };
  };
  const through = (payment: Payment, quoteId: string, minOut: bigint, paid?: string): PricedPress => ({
    ask: { trade: { ...trade, quote_id: quoteId, min_out: minOut.toString() }, inCoin: payment.coinType, amountIn: payment.atoms, outCoin: coin_type, minOut },
    ...(paid ? { paid } : {}),
    signed,
    landed: (transaction) => {
      landed(transaction);
      return {};
    },
  });
  /** Pays with a coin that is first swapped into the curve's own. */
  const swappedIn = async (payment: Payment, other: boolean) => {
    const { quoteId, least, minOut } = await curvePayment(kit, payment, launch, tolerance);
    return through(payment, quoteId, minOut, other ? `${spent(payment)} → ${amountWithSymbol(least, quote.decimals, quote.symbol)}` : undefined);
  };
  const pays = (payment: Payment, other: boolean) => sameCoinType(launch.quoteType, payment.coinType) ? direct(payment, other ? spent(payment) : undefined) : swappedIn(payment, other);

  if (!buy.pill.routes) return pays(quickPayment(buy), false);
  // The Quick Buy coin was short when the pill was drawn: the wallet as it is now says what pays.
  const wallet = await quickWallet(kit, buy);
  if (wallet.quick !== null && wallet.quick.atoms >= wallet.want) return pays(quickPayment(buy), false);
  if (sameCoinType(launch.quoteType, SOCIAL_TRADE_BASE_COINS[buy.pay])) {
    const routed = await quickCurveExactOut(kit, buy, wallet, launch);
    if ("failed" in routed) throw stop(routed.failed);
    const { atoms, paid, payment, minimumOut: minOut } = routed.ok;
    return through({ ...payment, atoms }, payment.quoteId, minOut, paid);
  }
  const { payment, other } = await shortPayment(kit, buy, wallet);
  return pays(payment, other);
}

/** Prices the swap into a curve's own coin, and the least the curve then gives: one tolerance for both, from end to end. */
async function curvePayment(kit: TradeKit, payment: Payment, launch: Launch, tolerance: number): Promise<Readonly<{ quoteId: string; least: bigint; minOut: bigint }>> {
  const out_coin = normalizeStructTag(launch.quoteType);
  const { quote_id, amount_out, min_out } = await offer(kit, {
    in_coin: payment.coinType, out_coin, side: tradeSide(payment.coinType, out_coin), amount_in: payment.atoms.toString(),
    // Part of the tolerance is kept for the curve's own price.
    slippage_bps: Math.max(1, Math.floor(tolerance / 2)),
  }, payment.symbol);
  const least = BigInt(min_out);
  const minOut = minimumOut(given(launch, "buy", BigInt(amount_out)), BigInt(tolerance));
  if (minOut <= 0n) throw tooSmall("buy");
  if (given(launch, "buy", least) < minOut) throw stop(NOT_SENT);
  return { quoteId: quote_id, least, minOut };
}

/** A sale on the curve. The server prices it again and swaps what the curve pays, but never below the least set here. */
async function curveSale(kit: TradeKit, { coin, payout, atoms, slippageBps }: SellJob, launchId: string, chain: Chain): Promise<PricedPress> {
  const { curve: { launch }, settled } = await liveCurve(kit, launchId, coin.coin_type, chain);
  const outCoin = SOCIAL_TRADE_BASE_COINS[payout];
  const slippage_bps = homeSlippage(slippageBps);
  const proceeds = given(launch, "sell", atoms);
  const same = sameCoinType(launch.quoteType, outCoin);
  const expected = same ? proceeds : await worth(kit, proceeds, normalizeStructTag(launch.quoteType), outCoin, slippage_bps);
  const minOut = minimumOut(expected, BigInt(slippage_bps));
  if (minOut <= 0n) throw tooSmall("sell");
  return {
    ask: {
      trade: { kind: "sale", coin_type: coin.coin_type, amount: atoms.toString(), min_out: minOut.toString(), launch_id: launchId, payout, slippage_bps },
      inCoin: coin.coin_type, amountIn: atoms, outCoin, minOut,
    },
    landed: (transaction) => {
      const sold = settled(transaction);
      return received(same && sold?.kind === "Sold" ? sold.quoteOutNet : undefined, payout);
    },
  };
}

/** What a curve's own coin is worth in the coin the trader is paid in. The wallet holds none of it yet, so this is a price, never an offer. */
async function worth(kit: TradeKit, atoms: bigint, from: string, into: string, slippage_bps: number): Promise<bigint> {
  if (atoms <= 0n) return 0n;
  const answer = await kit.quote({ in_coin: from, out_coin: into, side: tradeSide(from, into), amount_in: atoms.toString(), slippage_bps });
  if (answer.status !== "ok") throw stop(NOT_SENT);
  const { quote } = answer;
  const refused = quote.unavailable_reason === null ? null : sealRefusalLine(quote, "");
  if (refused) throw stop(refused);
  if (quote.amount_out === null || quote.amount_in !== atoms.toString() || !sameCoinType(quote.in_coin, from) || !sameCoinType(quote.out_coin, into)) throw stop(NOT_SENT);
  return BigInt(quote.amount_out);
}
