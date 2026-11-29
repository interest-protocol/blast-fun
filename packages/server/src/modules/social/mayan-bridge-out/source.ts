import {
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_MINIMUM_USDC,
  MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS,
  type MayanBridgeOutQuoteRequest,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import type { TradeRoute } from "@blast/core/modules/social/trades/cetus-route.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";

type SourceSwap = Readonly<{ router: TradeRouter; route: TradeRoute; slippageBps: number }>;

export async function bridgeOutSource(
  ask: MayanBridgeOutQuoteRequest,
  getRouter: () => TradeRouter,
  signal?: AbortSignal,
): Promise<Readonly<{
  bridgeAsk: MayanBridgeOutQuoteRequest & { from: "USDC" };
  sourceSwap: SourceSwap | null;
}> | null> {
  const amount = BigInt(ask.amountIn64);
  if (ask.from === "USDC") {
    return amount < MAYAN_BRIDGE_OUT_MINIMUM_USDC ? null : { bridgeAsk: { ...ask, from: "USDC" }, sourceSwap: null };
  }

  const router = getRouter();
  const answer = await router.findRoute({
    from: MAYAN_BRIDGE_OUT_INPUTS.SUI.contract,
    target: MAYAN_BRIDGE_OUT_INPUTS.USDC.contract,
    amount,
    byAmountIn: true,
    signal,
  });
  if (answer.status !== "route" || answer.route.amountIn !== amount) return null;
  const bridgeAmount = minOut(answer.route.amountOut, MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS);
  if (bridgeAmount < MAYAN_BRIDGE_OUT_MINIMUM_USDC) return null;
  return {
    bridgeAsk: { from: "USDC", to: ask.to, amountIn64: bridgeAmount.toString() },
    sourceSwap: { router, route: answer.route, slippageBps: MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS },
  };
}
