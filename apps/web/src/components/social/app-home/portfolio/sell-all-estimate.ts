import { defineBlastDeployment, type BlastDeploymentInput } from "@interest-protocol/blast-sdk/deployments";
import { previewSell } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag } from "@mysten/sui/utils";

import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { readCurve } from "#web/components/launchpad/trade/curve-read.ts";

import { tradeEstimateReader, type EstimateCoin } from "../../trade/trade-estimate.ts";
import type { TradeKit } from "../../trade/trade-kit.ts";
import type { QuickPay } from "../app-home-model";
import type { SellPlan } from "./portfolio-model.ts";
import { isDust, lossBps, payoutDollars, type SellAllCoin, type SellAllEstimate } from "./sell-all-model.ts";

export type CurveChain = Readonly<{ client: ClientWithCoreApi; manifest: BlastDeploymentInput }>;

export type SellAllPricing = Readonly<{
  payout: QuickPay;
  slippageBps: number;
  /** The payout coin in dollars; null when nobody prices it. */
  payoutUsd: number | null;
  kit: Pick<TradeKit, "quote" | "route">;
  /** Who finds a pool's price: the browser, or our server for a coin the browser has no route for. */
  asks: "browser" | "server";
  /** How a coin trades; `fresh` reads it again. */
  plan: (coin: SellAllCoin, fresh?: boolean) => Promise<SellPlan>;
  /** Null where curves cannot be read. */
  curves: CurveChain | null;
}>;

type Leg = Readonly<{ out: bigint; impactBps: number | null }>;
const NONE: SellAllEstimate = { status: "none" };
const TOO_SMALL: SellAllEstimate = { status: "none", small: true };
const UNREAD: SellAllEstimate = { status: "unread" };
const NO_ROUTE_HERE: SellAllEstimate = { status: "unread", serverMay: true };

/** A sale on the coin's own curve, in the curve's quote coin: the same preview the server sells by. */
async function curveLeg({ client, manifest }: CurveChain, launchId: string, coinType: string, atoms: bigint, signal: AbortSignal): Promise<Leg & Readonly<{ quote: EstimateCoin }> | SellAllEstimate | "closed"> {
  const read = await readCurve(client, defineBlastDeployment(manifest), launchId, Date.now(), signal);
  if (read.status !== "ok") return UNREAD;
  const { launch, quote } = read.curve;
  if (launch.lifecycle !== "Live") return "closed";
  if (normalizeStructTag(launch.memeType) !== normalizeStructTag(coinType)) return NONE;
  try {
    const sale = previewSell(launch, atoms, launch.sellBurnBps);
    return {
      out: sale.quoteOutNet,
      // How far below the price before it the curve pays, without its fees.
      impactBps: Number(sale.memeInEffective * 10_000n / sale.memeReserveAfter),
      quote: { ...quote, price: null },
    };
  } catch {
    // It rounds to nothing, or the curve holds too little to pay it.
    return TOO_SMALL;
  }
}

async function poolLeg({ kit, asks, slippageBps }: SellAllPricing, from: EstimateCoin, to: EstimateCoin, atoms: bigint, signal: AbortSignal): Promise<Leg | SellAllEstimate> {
  const inBrowser = kit.route && tradeEstimateReader({ findRoute: kit.route, coins: [from, to], fallback: null });
  const read = asks === "server" ? kit.quote : inBrowser;
  const answer = await read?.({ side: "sell", in_coin: from.coinType, out_coin: to.coinType, amount_in: atoms.toString(), slippage_bps: slippageBps }, signal);
  if (answer?.status !== "ok") return asks === "server" ? UNREAD : NO_ROUTE_HERE;
  const { amount_out, unavailable_reason, price_impact_bps } = answer.quote;
  if (unavailable_reason === "no_pool" || unavailable_reason === "not_tradable") return NONE;
  if (unavailable_reason !== null || amount_out === null) return UNREAD;
  const out = BigInt(amount_out);
  return out > 0n ? { out, impactBps: price_impact_bps } : TOO_SMALL;
}

/** The whole sale in the payout coin, once the coin's curve has paid `sale` in `from`. */
async function paidIn(pricing: SellAllPricing, from: EstimateCoin, to: EstimateCoin, sale: Leg, signal: AbortSignal): Promise<Leg | SellAllEstimate> {
  if (normalizeStructTag(from.coinType) === normalizeStructTag(to.coinType)) return sale;
  const pool = await poolLeg(pricing, from, to, sale.out, signal);
  if ("status" in pool) return pool;
  return { out: pool.out, impactBps: pool.impactBps === null || sale.impactBps === null ? null : sale.impactBps + pool.impactBps };
}

function priced(sale: Leg, coin: SellAllCoin, { payout, slippageBps, payoutUsd }: SellAllPricing, launchId?: string): SellAllEstimate {
  const least = minOut(sale.out, slippageBps);
  if (least <= 0n) return TOO_SMALL;
  const paid = payoutDollars(sale.out, payout, payoutUsd);
  const share = coin.usd && paid !== null ? paid / coin.usd : null;
  // A route's impact leaves out fees and a coin's own sell burn; what the coin is worth can be unknown.
  const losses = [sale.impactBps, lossBps(share)].filter((bps) => bps !== null);
  return { status: "priced", out: sale.out, minOut: least, impactBps: losses.length ? Math.max(...losses) : null, share, routeBps: sale.impactBps, ...(isDust(coin) && coin.usd ? { dustUsd: coin.usd } : {}), ...(launchId ? { launchId } : {}) };
}

/** What selling all of one coin brings in the payout coin now: through its curve, its pools, or the first into the second. */
export async function estimateSale(pricing: SellAllPricing, coin: SellAllCoin, signal: AbortSignal, fresh = false): Promise<SellAllEstimate> {
  const { symbol, decimals } = quickPayCoin(pricing.payout);
  const to: EstimateCoin = { coinType: SOCIAL_TRADE_BASE_COINS[pricing.payout], symbol, decimals, price: null };
  const plan = await pricing.plan(coin, fresh);
  if (plan.route === "none") return NONE;

  const whole: Leg = { out: BigInt(coin.atoms), impactBps: 0 };
  if (plan.route === "swap") {
    // A presale coin's pool may be one only the server can route through.
    const presale = coin.presaleId ? { venue: "aftermath" } : null;
    const sale = await paidIn(pricing, { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, price: null, presale }, to, whole, signal);
    return "status" in sale ? sale : priced(sale, coin, pricing);
  }
  const curve = pricing.curves ? await curveLeg(pricing.curves, plan.launchId, coin.coinType, whole.out, signal) : UNREAD;
  // It has moved to its pool since its plan was read.
  if (curve === "closed") return fresh ? NONE : estimateSale(pricing, coin, signal, true);
  if ("status" in curve) return curve;
  const sale = await paidIn(pricing, curve.quote, to, curve, signal);
  return "status" in sale ? sale : priced(sale, coin, pricing, plan.launchId);
}
