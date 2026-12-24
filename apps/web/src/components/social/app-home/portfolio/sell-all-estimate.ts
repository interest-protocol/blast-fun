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
import type { SellAllCoin, SellAllEstimate } from "./sell-all-model.ts";

export type CurveChain = Readonly<{ client: ClientWithCoreApi; manifest: BlastDeploymentInput }>;

export type SellAllPricing = Readonly<{
  payout: QuickPay;
  slippageBps: number;
  kit: Pick<TradeKit, "quote" | "route">;
  /** How a coin trades; `fresh` reads it again. */
  plan: (coin: SellAllCoin, fresh?: boolean) => Promise<SellPlan>;
  /** Null where curves cannot be read. */
  curves: CurveChain | null;
}>;

type Leg = Readonly<{ out: bigint; impactBps: number | null }>;
const NONE: SellAllEstimate = { status: "none" };
const UNREAD: SellAllEstimate = { status: "unread" };

/** A sale on the coin's own curve, in the curve's quote coin: the same preview the server sells by. */
async function curveLeg({ client, manifest }: CurveChain, launchId: string, coinType: string, atoms: bigint): Promise<Leg & Readonly<{ quote: EstimateCoin }> | SellAllEstimate | "closed"> {
  const read = await readCurve(client, defineBlastDeployment(manifest), launchId, Date.now());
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
    return NONE;
  }
}

async function poolLeg({ kit, slippageBps }: SellAllPricing, from: EstimateCoin, to: EstimateCoin, atoms: bigint, signal: AbortSignal): Promise<Leg | SellAllEstimate> {
  const read = kit.route ? tradeEstimateReader({ findRoute: kit.route, coins: [from, to], fallback: kit.quote }) : kit.quote;
  const answer = await read({ side: "sell", in_coin: from.coinType, out_coin: to.coinType, amount_in: atoms.toString(), slippage_bps: slippageBps }, signal);
  if (answer.status !== "ok") return UNREAD;
  const { amount_out, unavailable_reason, price_impact_bps } = answer.quote;
  if (unavailable_reason === "no_pool" || unavailable_reason === "not_tradable") return NONE;
  if (unavailable_reason !== null || amount_out === null) return UNREAD;
  const out = BigInt(amount_out);
  return out > 0n ? { out, impactBps: price_impact_bps } : NONE;
}

/** How far below its value a coin sells for `usd`, where the route gives no impact of its own; null when either is unknown. */
export function lossBps(coin: SellAllCoin, usd: number | null): number | null {
  if (!coin.usd || usd === null) return null;
  return Math.max(0, Math.round((1 - usd / coin.usd) * 10_000));
}

/** What selling all of one coin brings in the payout coin now: through its curve, its pools, or the first into the second. */
export async function estimateSale(pricing: SellAllPricing, coin: SellAllCoin, signal: AbortSignal, fresh = false): Promise<SellAllEstimate> {
  const { payout, slippageBps, curves } = pricing;
  const { symbol, decimals } = quickPayCoin(payout);
  const to: EstimateCoin = { coinType: SOCIAL_TRADE_BASE_COINS[payout], symbol, decimals, price: null };
  const plan = await pricing.plan(coin, fresh);
  if (plan.route === "none") return NONE;

  // A presale coin's pool may be one only the server can route through.
  const presale = coin.presaleId ? { venue: "aftermath" } : null;
  let from: EstimateCoin = { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, price: null, presale };
  let sale: Leg = { out: BigInt(coin.atoms), impactBps: 0 };
  if (plan.route === "curve") {
    const curve = curves ? await curveLeg(curves, plan.launchId, coin.coinType, sale.out) : UNREAD;
    // It has moved to its pool since its plan was read.
    if (curve === "closed") return fresh ? NONE : estimateSale(pricing, coin, signal, true);
    if ("status" in curve) return curve;
    from = curve.quote;
    sale = curve;
  }
  if (normalizeStructTag(from.coinType) !== normalizeStructTag(to.coinType)) {
    const pool = await poolLeg(pricing, from, to, sale.out, signal);
    if ("status" in pool) return pool;
    sale = { out: pool.out, impactBps: pool.impactBps === null || sale.impactBps === null ? null : sale.impactBps + pool.impactBps };
  }
  const least = minOut(sale.out, slippageBps);
  if (least <= 0n) return NONE;
  return {
    status: "priced",
    out: sale.out,
    minOut: least,
    impactBps: sale.impactBps,
    ...(plan.route === "curve" ? { launchId: plan.launchId } : {}),
  };
}
