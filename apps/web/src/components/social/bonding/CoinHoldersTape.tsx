"use client";

import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { HolderResults } from "#web/components/blast-ui/blocks/coin/HolderResults.tsx";
import { coinPanel } from "./coin-panel.tsx";

// Reserve and fetch eight rows. Fetching the default fifty would move the rest of the page.
const HOLDERS_SHOWN = 8;

export const CoinHoldersTape = coinPanel(HolderResults, function useHolders(coinType) {
  const client = useAppQueryClient();
  // Whether the stream is actually live, not whether the flag is on: a dead stream must not
  // slow this read to 60 s, which is how a page ends up showing numbers nobody is updating.
  const listening = useLiveListening();
  const { data, isPending, isError } = useQuery({
    queryKey: [...queryKeys.home.all, "coin-holders", coinType, HOLDERS_SHOWN, "avg_buy"],
    queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { limit: HOLDERS_SHOWN, why: true, averageBuy: true }),
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: marketPoll(listening),
  }, client);
  const supply = useContext(ChartMarketCapSupply);
  return { data, isPending, isError, supply };
});
