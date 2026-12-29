import { bcs } from "@mysten/sui/bcs";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { evaluateAppTrade } from "@blast/core/modules/sponsor/app-contracts.ts";
import type { BatchTrade, TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { TradeCoin } from "@blast/server/modules/social/trades/coins.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { readLiveLaunch, signingDeployment } from "@blast/server/modules/social/trades/curve-buy.ts";
import { sealTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";
import { buildTradeBatch, type BatchDependencies } from "@blast/server/modules/social/trades/trade-batch.ts";

import type { BuildResult, PriceRefusal, TradeAsk, TradePort, TradePrice } from "../chains.ts";
import { coinTypeOf, type SuiGas } from "./gas.ts";
import type { createPadTrades } from "./pads/trades.ts";
import { wholeSwaps } from "./whole-swaps.ts";
import { createSuiSwap, curveImpact, SWAP_SLIPPAGE_BPS, together, type Refused } from "./swap.ts";

const NO_FEE = { blastFeeBps: 0, blastFeeUsd: 0n } as const;

export type SuiTradeDependencies = Readonly<{
  batch: () => BatchDependencies;
  /** Without Blast's fee: for every sale, and for a coin on its Blast launch, as the app's contract list says. */
  freeRouter: () => TradeRouter;
  coins(coinTypes: readonly string[]): Promise<ReadonlyMap<string, TradeCoin>>;
  /** The Blast launch of a coin, also after it graduated. */
  launchOf(coinType: string): Promise<string | null>;
  /** Coins on another launchpad's curve. Null for every other coin. */
  pads: ReturnType<typeof createPadTrades>;
  gas: Pick<SuiGas, "reserveTrade">;
}>;

/**
 * Trades on Sui against USDC, over the website's own router, launches and sponsor. Blast's fee is the swap's own, on buys
 * only, and a coin on its Blast launch has none. Blast pays the gas under the sponsor's limits, not the app's daily one (owner's
 * ruling: no daily limit on trades).
 */
export function createSuiTrades({ batch, freeRouter, coins, launchOf, pads, gas }: SuiTradeDependencies): TradePort {
  const swap = createSuiSwap({ now: () => batch().now(), coins });

  /** The coin's launch while its curve trades. */
  async function liveLaunch(coinType: string) {
    const launchId = await launchOf(coinType);
    if (!launchId) return null;
    const dependencies = batch();
    const launch = await readLiveLaunch(dependencies.chain, await signingDeployment(dependencies), launchId).catch((error: unknown) => {
      if (error instanceof SocialRouteError && error.code === "invalid_request") return null;
      throw error;
    });
    return launch?.memeType === coinType ? { launch, launchId } : null;
  }

  const routerFor = (side: TradeAsk["side"], onLaunch: boolean) => (side === "sell" || onLaunch ? freeRouter() : batch().router);

  async function priceBuy(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | PriceRefusal> {
    const coinType = coinTypeOf(ask.assetId);
    const live = await liveLaunch(coinType);
    const target = live?.launch.quoteType ?? coinType;
    const router = routerFor("buy", live !== null);
    const feeBps = router.fee?.bps ?? 0;
    const swapped = target === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, USDC_COIN_TYPE, target, ask.payAtoms, signal);
    if (swapped && "refused" in swapped) return swapped;
    const fee = swapped ? { blastFeeBps: feeBps, blastFeeUsd: ask.payAtoms * BigInt(feeBps) / 10_000n } : NO_FEE;
    const paid = swapped?.route.amountOut ?? ask.payAtoms;
    const bought = live ? previewBuy(live.launch, paid) : null;
    // From the target on the curve gives the rest back in its own coin, which stops the trade (`spendsWholeSwap`).
    if (swapped && bought?.crossedThreshold) return { refused: "no_route", details: { reason: "nearly_full" } };
    const receiveAtoms = bought?.memeOutNet ?? paid;
    if (receiveAtoms <= 0n) return { refused: "no_route" };
    const curve = live ? curveImpact(paid, receiveAtoms, (amount) => previewBuy(live.launch, amount).memeOutNet) : null;
    return { ...fee, receiveAtoms, minReceiveAtoms: minOut(receiveAtoms, ask.slippageBps), priceImpactBps: together(live !== null, curve, swapped), launchpad: null, blastCostUsd: 0n };
  }

  async function priceSale(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | Refused> {
    const coinType = coinTypeOf(ask.assetId);
    const live = await liveLaunch(coinType);
    const from = live?.launch.quoteType ?? coinType;
    const router = routerFor("sell", live !== null);
    const sold = live ? previewSell(live.launch, ask.payAtoms, live.launch.sellBurnBps).quoteOutNet : ask.payAtoms;
    if (sold <= 0n) return { refused: "no_route" };
    const swapped = from === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, from, USDC_COIN_TYPE, sold, signal);
    if (swapped && "refused" in swapped) return swapped;
    const receiveAtoms = swapped?.route.amountOut ?? sold;
    const curve = live ? curveImpact(ask.payAtoms, sold, (amount) => previewSell(live.launch, amount, live.launch.sellBurnBps).quoteOutNet) : null;
    return {
      ...NO_FEE, receiveAtoms, minReceiveAtoms: minOut(receiveAtoms, ask.slippageBps), priceImpactBps: together(live !== null, curve, swapped), launchpad: null, blastCostUsd: 0n,
    };
  }

  /** The buy as the batch builder takes it. The offer is ours, sealed and opened in this process. */
  async function buyTrade(ask: Parameters<TradePort["build"]>[0], live: Awaited<ReturnType<typeof liveLaunch>>, router: TradeRouter, signal: AbortSignal): Promise<BatchTrade | Extract<BuildResult, { refused: unknown }>> {
    const coinType = coinTypeOf(ask.assetId);
    const target = live?.launch.quoteType ?? coinType;
    const base = live && { kind: "curve_buy" as const, coin_type: coinType, launch_id: live.launchId, min_out: ask.minReceiveAtoms.toString() };
    if (base && target === USDC_COIN_TYPE) return { ...base, amount: ask.payAtoms.toString() };
    const swapped = await swap(router, ask.contractsVersion, USDC_COIN_TYPE, target, ask.payAtoms, signal);
    if ("refused" in swapped) return { refused: "no_route" };
    const { route } = swapped;
    if (!live && route.amountOut < ask.minReceiveAtoms) return { refused: "price_changed" };
    const { quoteKey, now } = batch();
    const slippageBps = live ? SWAP_SLIPPAGE_BPS : ask.slippageBps;
    const quoteId = sealTradeQuote(quoteKey, {
      accountId: ask.sender, sender: ask.sender, side: "buy", inCoin: USDC_COIN_TYPE, outCoin: target, amountIn: ask.payAtoms, amountOut: route.amountOut,
      minOut: live ? minOut(route.amountOut, slippageBps) : ask.minReceiveAtoms, slippageBps, priceImpactBps: swapped.impact, blastFeeBps: router.fee?.bps ?? 0,
      issuedAtMs: now(), expiresAtMs: now() + 60_000, route,
    });
    return base ? { ...base, quote_id: quoteId } : { kind: "quote", coin_type: coinType, quote_id: quoteId };
  }

  return Object.freeze({
    chain: "sui",
    price: async (ask, signal) => (await pads.price(ask, signal)) ?? (ask.side === "buy" ? priceBuy(ask, signal) : priceSale(ask, signal)),

    async build(ask, signal) {
      const padTrade = await pads.build(ask, signal);
      if (padTrade) return padTrade;
      const coinType = coinTypeOf(ask.assetId);
      const live = await liveLaunch(coinType);
      const router = routerFor(ask.side, live !== null);
      // A coin can leave its launch between the price and now. Nobody signs another fee than the one they saw.
      const takenBps = live?.launch.quoteType === USDC_COIN_TYPE ? 0 : router.fee?.bps ?? 0;
      if (takenBps !== ask.feeBps) return { refused: "price_changed" };
      const payCoin = ask.side === "buy" ? USDC_COIN_TYPE : coinType;
      const trade = ask.side === "buy" ? await buyTrade(ask, live, router, signal) : {
        kind: "sale" as const, coin_type: coinType, amount: ask.payAtoms.toString(), min_out: ask.minReceiveAtoms.toString(), payout: "usdc" as const,
        slippage_bps: ask.slippageBps, ...(live && { launch_id: live.launchId }),
      };
      if ("refused" in trade) return trade;
      const { kind, left_out: [leftOut] } = await buildTradeBatch({ ...batch(), router: wholeSwaps(router, payCoin), spendsWholeSwap: true }, { trades: [trade] }, { accountId: ask.sender, sender: ask.sender }, signal);
      if (!kind) return { refused: refusalOf(leftOut?.reason ?? "try_again") };
      const checked = evaluateAppTrade({ kind: bcs.TransactionKind.parse(kind.sponsored), side: ask.side, sender: ask.sender, contractsVersion: ask.contractsVersion });
      if (!checked.allowed) {
        observeMetric("social.app_order", { outcome: "contracts_refused", code: checked.code });
        return { refused: "no_route" };
      }
      const usdc = `sui:${USDC_COIN_TYPE}`;
      return gas.reserveTrade({
        sender: ask.sender, kindBytes: kind.sponsored, contractsVersion: ask.contractsVersion, signal,
        pay: { assetId: ask.side === "buy" ? usdc : ask.assetId, atoms: ask.payAtoms },
        receive: { assetId: ask.side === "buy" ? ask.assetId : usdc, minAtoms: ask.minReceiveAtoms, to: ask.sender, promised: true },
      });
    },
  });
}

/** `try_again` says nothing about the trade, so it is no answer: the next look builds again. */
function refusalOf(reason: TradeBatchReason) {
  switch (reason) {
    case "price_moved": return "price_changed";
    case "insufficient_balance": return "balance_changed";
    case "no_market":
    case "cannot_trade": return "no_route";
    case "try_again": throw new PresaleRouteError("service_unavailable");
  }
}
