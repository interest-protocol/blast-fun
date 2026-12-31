"use client";

import type { ReactNode } from "react";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useSwapFormControls } from "../../coins/SwapForm.tsx";
import type { TradeAmount } from "../../trade/trade-ticket.ts";
import { focusKey, type SwapControls, type SwapPair } from "./swap-dialog-model.ts";
import { useSwapTrading, type SwapTradeEnd } from "./use-swap-trading.ts";

type AggregatorSwapProps = Readonly<{
  pair: SwapPair;
  field: TradeAmount;
  /** Null while the typed slippage is not a number: no quote is asked. */
  slippageBps: number | null;
  active: boolean;
  onField: (next: TradeAmount) => void;
  onFlip: (next: TradeAmount) => void;
  onEnd: (end: SwapTradeEnd) => void;
  retryRoute: (() => void) | null;
  children: (controls: SwapControls) => ReactNode;
}>;

/** The V1 swap controller over the dialog's pair: the aggregator's quotes and the one trade path. */
export function AggregatorSwap({ pair, field, slippageBps, active, onField, onFlip, onEnd, retryRoute, children }: AggregatorSwapProps) {
  const { amountsHidden } = useShellPrefs();
  const { trading, walletFee } = useSwapTrading(active, onEnd);
  // With no coin to get yet, the controller reads the pay side only (a pair of one coin asks no quote).
  const controls = useSwapFormControls({
    active: active && slippageBps !== null, inCoin: pair.pay, outCoin: pair.get ?? pair.pay, field, onField, persistent: true, detail: false, onDetail: () => undefined,
    slippageBps: slippageBps ?? undefined,
    focus: focusKey(pair), onFlip, onPick: () => undefined, trading, walletFee, hidden: amountsHidden, focusAmount: false,
  });
  // Recheck the launch after an unavailable quote only on an explicit press, with no trade in progress.
  const idle = !controls.locked && !controls.waiting;
  const noQuote = !controls.hasQuote && (controls.rateState === "failed" || controls.routeError !== null);
  const canRetry = retryRoute !== null && idle && noQuote && !controls.cta.enabled;
  if (!canRetry) return children(controls);
  return children({
    ...controls,
    quoteError: controls.quoteError ?? controls.routeError,
    cta: { label: "Retry", enabled: true, busy: false, action: "retry" },
    press: () => {
      controls.retryPrice?.();
      retryRoute();
    },
  });
}
