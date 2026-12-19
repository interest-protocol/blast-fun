"use client";

import { useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { BuyerMetric, TraderPanel } from "#web/components/blast-ui/blocks/coin/TraderResults.tsx";
import { withOwnNames } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { coinPanel } from "./coin-panel.tsx";

function useCoinInsights(coinType: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...queryKeys.home.all, "coin-traders", coinType, "all"],
    queryFn: async ({ signal }) => {
      const page = await fetchCoinHolders(coinType, signal, { limit: 1, insights: true, allTraders: true });
      if (page.coin_type !== coinType || !page.insights) throw new Error("Missing coin insights");
      return page.insights;
    },
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => enabled ? pollInterval(60_000, query) : false,
  }, useAppQueryClient());
}

// Checks shares the ranking read only while the row is in view.
export const BuyerCheck = coinPanel(BuyerMetric, function useBuyerMetric(coinType) {
  const row = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!row.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(row.current);
    return () => observer.disconnect();
  }, []);
  const read = useCoinInsights(coinType, visible);
  return { row, data: read.isSuccess ? read.data : null, settled: read.isFetched };
});

/** A ranking the server declined (too many trades, or out of time) is stated, never shown as an empty board. */
function traderMessage(read: ReturnType<typeof useCoinInsights>) {
  if (!read.isSuccess) return publicErrorMessage(read.error, "Traders unavailable.", "coin_insights_unavailable");
  return read.data.public_traders ? "" : "Not available right now.";
}

export const CoinTopTraders = coinPanel(TraderPanel, function useTraderPanel(coinType) {
  const read = useCoinInsights(coinType);
  // The viewer's own unnamed wallets read as the viewer, from the page's shared account only.
  const names = withOwnNames(new Map(), useContext(SocialAccountContext)?.account);
  return {
    names,
    data: read.isSuccess ? read.data : null, pending: read.isPending, fetching: read.isFetching,
    message: traderMessage(read),
    retry: () => void read.refetch(),
  };
});
