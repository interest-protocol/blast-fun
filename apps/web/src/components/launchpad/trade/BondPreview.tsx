"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { CoinTradeVisibility } from "#web/components/social/coins/coin-trade-visibility.ts";
import type { BondProjection } from "./curve-trade-rail-model.ts";

const Validated = createContext<BondProjection | null>(null);
const Confirm = createContext<((projection: BondProjection | null) => void) | null>(null);
const Publish = createContext<((projection: BondProjection | null) => void) | null>(null);
const Preview = createContext<BondProjection | null>(null);

/** Scoped to the launch, including the portal that hosts the ticket. The bar checks the preview against the live reserve before the ticket can show it. */
export function BondPreview({ children }: Readonly<{ children: ReactNode }>) {
  const [value, setValue] = useState<BondProjection | null>(null);
  const [checked, setChecked] = useState<BondProjection | null>(null);
  return <Publish value={setValue}><Confirm value={setChecked}>
    <Preview value={value}><Validated value={checked === value ? checked : null}>{children}</Validated></Preview>
  </Confirm></Publish>;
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

export function useConfirmedBondPreview(estimate: BondProjection | undefined) {
  const valid = useContext(Validated);
  return valid && valid.reserve === estimate?.reserve && valid.target === estimate.target && valid.afterBps === estimate.afterBps
    ? (Number(valid.afterBps) / 100).toString() + "%" : undefined;
}
