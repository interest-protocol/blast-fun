"use client";

import { useQuery } from "@tanstack/react-query";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { readTradeMarket } from "#web/components/launchpad/trade/trade-market.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/**
 * Where the page's coin trades and what its chart reads. A graduation asks again (`refetch`), and so does a presale that
 * starts to trade (`presale`); otherwise it rarely changes.
 */
export function useTradeMarket(coinType: string | null, expected: ExpectedDeployment | null, presale: boolean) {
  return useQuery({
    queryKey: ["trade-market", coinType, expected?.deployment ?? null, presale],
    queryFn: ({ signal }) => readTradeMarket(coinType ?? "", browserMarketDependencies(expected), signal),
    enabled: coinType !== null,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  }, useAppQueryClient());
}

export type TradeMarketRead = Pick<ReturnType<typeof useTradeMarket>, "data" | "isError">;
