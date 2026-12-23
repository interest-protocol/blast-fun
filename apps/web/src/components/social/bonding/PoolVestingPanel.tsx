"use client";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { ReactNode } from "react";
import { useDirectory, useReleaseClock } from "../../vesting/use-directory.ts";
import { useActiveWallet } from "../use-active-wallet.ts";

import { coinPanel } from "./coin-panel.tsx";
import { VestingPanel } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";

type Source = Readonly<{ open: () => void; children: ReactNode }> | Readonly<{ symbol: string }>;

export const CoinVesting = coinPanel(VestingPanel, function useCoinVesting(coinType, source?: Source) {
  const { open, children } = source && "open" in source ? source : {};
  const read = useDirectory(coinType);
  const rows = read.data?.pages.flatMap(page => page.schedules) ?? [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, open ? "amounts" : "list");
  const active = useActiveWallet(!open);
  const figures = { rows, now, partial: !!read.hasNextPage, aggregate: read.data?.pages[0]?.aggregate };
  const listed = indexedPoolCoin(coinType);
  // Any coin can be vested, so every coin kind offers the same action.
  const symbol = source && "symbol" in source ? source.symbol : listed?.symbol;
  const vestCoin = symbol ? { coinType: listed?.coinType ?? coinType, symbol } : undefined;
  return { ...figures, open, children, vestCoin, wallet: active.isError ? null : active.wallet?.address ?? null,
    error: read.isError, pending: read.isPending, loading: read.isFetchingNextPage, moreFailed: read.isFetchNextPageError,
    retry: () => void read.refetch(), more: () => void read.fetchNextPage() };
});
