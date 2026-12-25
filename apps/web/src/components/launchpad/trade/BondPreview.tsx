"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { CoinTradeVisibility } from "#web/components/social/coins/coin-trade-visibility.ts";
import type { BondProjection } from "./curve-trade-rail-model.ts";

const Validated = createContext<BondProjection | null>(null);
const Confirm = createContext<((projection: BondProjection | null) => void) | null>(null);
const Publish = createContext<((projection: BondProjection | null) => void) | null>(null);
const Preview = createContext<BondProjection | null>(null);

export const bondPreviewContexts = { Publish, Confirm, Preview, Validated };

export function useBondPreviewState() {
  const [value, setValue] = useState<BondProjection | null>(null);
  const [checked, setChecked] = useState<BondProjection | null>(null);
  return { value, setValue, checked, setChecked };
}

export function usePublishBondPreview(projection: BondProjection | undefined, canReview: boolean, phase: string) {
  const publish = useContext(Publish);
  const visible = useContext(CoinTradeVisibility) && canReview && phase === "editing";
  const { reserve, target, afterBps } = projection ?? {};
  useEffect(() => {
    if (!publish || !visible || reserve === undefined || target === undefined || afterBps === undefined) return;
    publish({ reserve, target, afterBps });
    return () => publish(null);
  }, [publish, visible, reserve, target, afterBps]);
}

export function useBondPreview(reserve: bigint | null | undefined, target: bigint | null | undefined) {
  const quote = useContext(Preview);
  const confirm = useContext(Confirm);
  const matched = quote && quote.reserve === reserve && quote.target === target ? quote : null;
  useEffect(() => {
    confirm?.(matched);
    return () => confirm?.(null);
  }, [confirm, matched]);
  return matched ? Number(matched.afterBps) / 100 : null;
}

/** How far the curve is after the buy, once the chart shows the same; null until then. */
export function useConfirmedBondPreview(estimate: BondProjection | undefined): string | null {
  const valid = useContext(Validated);
  return valid && valid.reserve === estimate?.reserve && valid.target === estimate.target && valid.afterBps === estimate.afterBps
    ? (Number(valid.afterBps) / 100).toString() + "%" : null;
}
