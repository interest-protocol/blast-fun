"use client";

import { useState } from "react";

import type { WalletCoinView } from "./coin-model";

export type SettledPayDefault = Readonly<{ coin: WalletCoinView | null; settled: boolean }>;

/**
 * The default decided once, the first time `decided` is known, and kept: a later balance read,
 * a poll or a price move never swaps the coin under an amount typed in it. Decided while the person
 * is already `editing` an amount, it keeps the ticket's own coin (null) for the same reason. A new
 * wallet or account (`identity`) decides again.
 */
export function useSettledPayDefault(decided: WalletCoinView | null | undefined, editing: boolean, identity: string): SettledPayDefault {
  const [settled, setSettled] = useState<Readonly<{ coin: WalletCoinView | null; identity: string }> | null>(null);
  const current = settled?.identity === identity ? settled : null;
  if (current === null && decided !== undefined) {
    const next = { coin: editing ? null : decided, identity };
    setSettled(next);
    return { coin: next.coin, settled: true };
  }
  return { coin: current?.coin ?? null, settled: current !== null };
}
