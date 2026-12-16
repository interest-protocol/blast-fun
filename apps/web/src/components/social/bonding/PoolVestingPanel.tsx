"use client";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { ReactNode } from "react";
import { useDirectory, useReleaseClock } from "../../vesting/use-directory.ts";
import { useActiveWallet } from "../use-active-wallet.ts";

import { coinPanel } from "./coin-panel.tsx";
import { VestingPanel } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";

export const CoinVesting = coinPanel(VestingPanel, function useCoinVesting(coinType, source?: { open: () => void; children: ReactNode }) {
  const { open, children } = source ?? {};
  const read = useDirectory(coinType);
  const rows = read.data?.pages.flatMap(page => page.schedules) ?? [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, open ? "amounts" : "list");
  const active = useActiveWallet(!open);
  const figures = { rows, now, partial: !!read.hasNextPage, aggregate: read.data?.pages[0]?.aggregate };
  const listed = indexedPoolCoin(coinType);
  const vestCoin = listed ? { coinType: listed.coinType, symbol: listed.symbol } : undefined;
  return { ...figures, open, children, vestCoin, wallet: active.isError ? null : active.wallet?.address ?? null,
    error: read.isError, pending: read.isPending, loading: read.isFetchingNextPage, moreFailed: read.isFetchNextPageError,
    retry: () => void read.refetch(), more: () => void read.fetchNextPage() };
});
