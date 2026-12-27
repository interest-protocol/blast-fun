import { appRouteRefusal, type AppContractsRefusal } from "@blast/core/modules/sponsor/app-contracts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { TradeRoute } from "@blast/core/modules/social/trades/cetus-route.ts";
import { priceRoute } from "@blast/core/modules/social/trades/route-quote.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import type { TradeCoin } from "@blast/server/modules/social/trades/coins.ts";
import { impactFromReference } from "@blast/server/modules/social/trades/reference.ts";

/**
 * How far the swap before a launch may move. Its minimum is all the launch gets, and the rest comes back in the launch's
 * own coin, so this stays small: the person's own limit is held on the coin they buy.
 */
export const SWAP_SLIPPAGE_BPS = 50;

export type Refused = Readonly<{ refused: AppContractsRefusal }>;
export type Swap = Readonly<{ route: TradeRoute; impact: number | null }>;

/** A swap's price over the website's router, through contracts the app knows. */
export function createSuiSwap({ now, coins }: Readonly<{ now: () => number; coins(coinTypes: readonly string[]): Promise<ReadonlyMap<string, TradeCoin>> }>) {
  return async function swap(router: TradeRouter, contractsVersion: number, from: string, target: string, amount: bigint, signal: AbortSignal): Promise<Swap | Refused> {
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
      { inCoin: from, outCoin: target, side: "buy", slippageBps: SWAP_SLIPPAGE_BPS }, answer.route, { in: paid, out: bought }, now(), router.fee?.bps ?? 0,
    );
    return { route: answer.route, impact };
  }
}

/** What the trade's size costs on a curve, against a hundredth of it. Null when that is too small to say. */
export function curveImpact(amountIn: bigint, amountOut: bigint, preview: (amount: bigint) => bigint): number | null {
  const small = amountIn / 100n;
  return small === 0n ? null : impactFromReference({ amountIn, amountOut }, { amountIn: small, amountOut: preview(small) });
}

/** A launch has its curve's impact and its swap's. Null when a part is not known. */
export function together(onCurve: boolean, curve: number | null, swapped: Swap | null): number | null {
  if (!onCurve) return swapped?.impact ?? null;
  return curve === null || (swapped && swapped.impact === null) ? null : curve + (swapped?.impact ?? 0);
}
