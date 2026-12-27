"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { readTradeMarket } from "#web/components/launchpad/trade/trade-market.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { marketRetryDelay } from "../coin-home/market-refresh.ts";

/** The stream tells of a graduation at once; the read it sends us to may be some seconds behind. */
const MOVED_RETRY_MS = 5_000;

/**
 * Where the page's coin trades and what its chart reads. After a graduation (`onMoved`) it is asked until it names the
 * pool, and a presale that starts to trade (`presale`) asks again; otherwise it rarely changes.
 */
export function useTradeMarket(coinType: string | null, expected: ExpectedDeployment | null, presale: boolean) {
  const [moved, setMoved] = useState<string | null>(null);
  const read = useQuery({
    queryKey: ["trade-market", coinType, expected?.deployment ?? null, presale],
    queryFn: ({ signal }) => readTradeMarket(coinType ?? "", browserMarketDependencies(expected), signal),
    enabled: coinType !== null,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: ({ state: { data } }) => (moved !== null && moved === coinType && data?.kind === "launch" && data.onCurve ? MOVED_RETRY_MS : false),
    retry: 1,
    retryDelay: marketRetryDelay,
  }, useAppQueryClient());
  const onMoved = () => {
    setMoved(coinType);
    void read.refetch();
  };
  return { read, onMoved };
}

export type TradeMarketRead = Pick<ReturnType<typeof useTradeMarket>["read"], "data" | "isError">;
