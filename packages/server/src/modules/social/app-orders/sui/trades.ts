import { bcs } from "@mysten/sui/bcs";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { appRouteRefusal, evaluateAppTrade, type AppContractsRefusal } from "@blast/core/modules/sponsor/app-contracts.ts";
import type { BatchTrade, TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import type { TradeRoute } from "@blast/core/modules/social/trades/cetus-route.ts";
import { priceRoute } from "@blast/core/modules/social/trades/route-quote.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { TradeCoin } from "@blast/server/modules/social/trades/coins.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { readLiveLaunch, signingDeployment } from "@blast/server/modules/social/trades/curve-buy.ts";
import { sealTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";
import { impactFromReference } from "@blast/server/modules/social/trades/reference.ts";
import { buildTradeBatch, type BatchDependencies } from "@blast/server/modules/social/trades/trade-batch.ts";

import type { BuildResult, TradeAsk, TradePort, TradePrice } from "../chains.ts";
import { coinTypeOf, type SuiGas } from "./gas.ts";

/**
 * How far the swap before a launch may move. Its minimum is all the launch gets, and the rest comes back in the launch's
 * own coin, so this stays small: the person's own limit is held on the coin they buy.
 */
const SWAP_SLIPPAGE_BPS = 50;
const NO_FEE = { blastFeeBps: 0, blastFeeUsd: 0n } as const;

export type SuiTradeDependencies = Readonly<{
  batch: () => BatchDependencies;
  /** For a coin on its Blast launch: without Blast's fee, as the app's contract list says. */
  launchRouter: () => TradeRouter;
  coins(coinTypes: readonly string[]): Promise<ReadonlyMap<string, TradeCoin>>;
  /** The Blast launch of a coin, also after it graduated. */
  launchOf(coinType: string): Promise<string | null>;
  gas: Pick<SuiGas, "reserveTrade">;
}>;

type Refused = Readonly<{ refused: AppContractsRefusal }>;
type Swap = Readonly<{ route: TradeRoute; impact: number | null }>;

/**
 * Trades on Sui against USDC, over the website's own router, launches and sponsor. Blast's fee is the swap's own, so a
 * launch that takes USDC itself has none. Blast pays the gas under the sponsor's limits, not the app's daily one (owner's
 * ruling: no daily limit on trades).
 */
export function createSuiTrades({ batch, launchRouter, coins, launchOf, gas }: SuiTradeDependencies): TradePort {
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

  async function swap(router: TradeRouter, contractsVersion: number, from: string, target: string, amount: bigint, signal: AbortSignal): Promise<Swap | Refused> {
    const known = await coins([from, target]);
    const [paid, bought] = [known.get(from), known.get(target)];
    if (!paid || !bought) return { refused: "no_route" };
    const pooled = [paid, bought].find((coin) => coin.aftermathPool !== null);
    const answer = await router.findRoute({
      from, target, amount, byAmountIn: true, aftermath: pooled ? { coinType: pooled.coinType, poolId: pooled.aftermathPool! } : null, signal,
    });
    if (answer.status === "no_route") return { refused: "no_route" };
    if (answer.status !== "route" || answer.route.amountIn !== amount) throw new SocialRouteError("service_unavailable");
    const unknown = appRouteRefusal(answer.route, contractsVersion);
    if (unknown) return { refused: unknown };
    const { impact } = priceRoute(
      { inCoin: from, outCoin: target, side: "buy", slippageBps: SWAP_SLIPPAGE_BPS }, answer.route, { in: paid, out: bought }, batch().now(), router.fee?.bps ?? 0,
    );
    return { route: answer.route, impact };
  }

  const routerFor = (onLaunch: boolean) => (onLaunch ? launchRouter() : batch().router);

  async function priceBuy(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | Refused> {
    const coinType = coinTypeOf(ask.assetId);
    const live = await liveLaunch(coinType);
    const target = live?.launch.quoteType ?? coinType;
    const router = routerFor(live !== null);
    const feeBps = router.fee?.bps ?? 0;
    const swapped = target === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, USDC_COIN_TYPE, target, ask.payAtoms, signal);
    if (swapped && "refused" in swapped) return swapped;
    const fee = swapped ? { blastFeeBps: feeBps, blastFeeUsd: ask.payAtoms * BigInt(feeBps) / 10_000n } : NO_FEE;
    const paid = swapped ? (live ? minOut(swapped.route.amountOut, SWAP_SLIPPAGE_BPS) : swapped.route.amountOut) : ask.payAtoms;
    const receiveAtoms = live ? previewBuy(live.launch, paid).memeOutNet : paid;
    if (receiveAtoms <= 0n) return { refused: "no_route" };
    const curve = live ? curveImpact(paid, receiveAtoms, (amount) => previewBuy(live.launch, amount).memeOutNet) : null;
    return { ...fee, receiveAtoms, minReceiveAtoms: minOut(receiveAtoms, ask.slippageBps), priceImpactBps: together(live !== null, curve, swapped), launchpad: null, blastCostUsd: 0n };
  }

  async function priceSale(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | Refused> {
    const coinType = coinTypeOf(ask.assetId);
    const live = await liveLaunch(coinType);
    const from = live?.launch.quoteType ?? coinType;
    const router = routerFor(live !== null);
    const sold = live ? previewSell(live.launch, ask.payAtoms, live.launch.sellBurnBps).quoteOutNet : ask.payAtoms;
    if (sold <= 0n) return { refused: "no_route" };
    const swapped = from === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, from, USDC_COIN_TYPE, sold, signal);
    if (swapped && "refused" in swapped) return swapped;
    const receiveAtoms = swapped?.route.amountOut ?? sold;
    const curve = live ? curveImpact(ask.payAtoms, sold, (amount) => previewSell(live.launch, amount, live.launch.sellBurnBps).quoteOutNet) : null;
    return {
      ...(swapped ? { blastFeeBps: router.fee?.bps ?? 0, blastFeeUsd: swapped.route.blastFee } : NO_FEE),
      receiveAtoms, minReceiveAtoms: minOut(receiveAtoms, ask.slippageBps), priceImpactBps: together(live !== null, curve, swapped), launchpad: null, blastCostUsd: 0n,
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
    price: (ask, signal) => (ask.side === "buy" ? priceBuy(ask, signal) : priceSale(ask, signal)),

    async build(ask, signal) {
      const coinType = coinTypeOf(ask.assetId);
      const live = await liveLaunch(coinType);
      const router = routerFor(live !== null);
      // A coin can leave its launch between the price and now. Nobody signs another fee than the one they saw.
      const takenBps = live?.launch.quoteType === USDC_COIN_TYPE ? 0 : router.fee?.bps ?? 0;
      if (takenBps !== ask.feeBps) return { refused: "price_changed" };
      const trade = ask.side === "buy" ? await buyTrade(ask, live, router, signal) : {
        kind: "sale" as const, coin_type: coinType, amount: ask.payAtoms.toString(), min_out: ask.minReceiveAtoms.toString(), payout: "usdc" as const,
        slippage_bps: ask.slippageBps, ...(live && { launch_id: live.launchId }),
      };
      if ("refused" in trade) return trade;
      const { kind, left_out: [leftOut] } = await buildTradeBatch({ ...batch(), router }, { trades: [trade] }, { accountId: ask.sender, sender: ask.sender }, signal);
      if (!kind) return { refused: refusalOf(leftOut?.reason ?? "try_again") };
      const checked = evaluateAppTrade({ kind: bcs.TransactionKind.parse(kind.sponsored), sender: ask.sender, contractsVersion: ask.contractsVersion });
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

/** What the trade's size costs on a curve, against a hundredth of it. Null when that is too small to say. */
function curveImpact(amountIn: bigint, amountOut: bigint, preview: (amount: bigint) => bigint): number | null {
  const small = amountIn / 100n;
  return small === 0n ? null : impactFromReference({ amountIn, amountOut }, { amountIn: small, amountOut: preview(small) });
}

/** A launch has its curve's impact and its swap's. Null when a part is not known. */
function together(onCurve: boolean, curve: number | null, swapped: Swap | null): number | null {
  if (!onCurve) return swapped?.impact ?? null;
  return curve === null || (swapped && swapped.impact === null) ? null : curve + (swapped?.impact ?? 0);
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
