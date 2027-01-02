"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useSaleInterval } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { presaleDetailQuery } from "../presale-queries";
import type { WalletCoinView } from "./coin-model";
import { presaleCoinView } from "./swap-client";

/** A sale's coin as its sale stands now, so a window left open follows a sale that ends or launches. */
export function useLiveTradeCoin(coin: WalletCoinView, enabled: boolean): WalletCoinView;
export function useLiveTradeCoin(coin: WalletCoinView | null, enabled: boolean): WalletCoinView | null;
export function useLiveTradeCoin(coin: WalletCoinView | null, enabled: boolean): WalletCoinView | null {
  const id = coin?.presale?.presaleId ?? "";
  const reads = enabled && id !== "";
  const refetchInterval = useSaleInterval(id);
  const { data: live } = useQuery({
    ...presaleDetailQuery(id),
    enabled: reads,
    refetchInterval,
    select: (body) => presaleCoinView(body, id),
  }, useAppQueryClient());
  return useMemo(() => {
    // A sale read from before the launch never takes a coin's market away.
    if (coin === null || !reads || !live || (coin.presale?.trading && !live.presale?.trading)) return coin;
    return { ...coin, presale: live.presale, price: live.price, iconUrl: live.iconUrl };
  }, [coin, live, reads]);
}
