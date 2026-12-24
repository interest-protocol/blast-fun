"use client";

import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { BuyerMetric, TraderPanel } from "#web/components/blast-ui/blocks/coin/TraderResults.tsx";
import { ownKeys, withOwnNames } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { coinPanel } from "./coin-panel.tsx";

/** `poll`: re-read every minute; off, the read still answers once (a check is ready before it is scrolled to). */
function useCoinInsights(coinType: string, poll = true) {
  return useQuery({
    queryKey: [...queryKeys.home.all, "coin-traders", coinType, "all"],
    queryFn: async ({ signal }) => {
      const page = await fetchCoinHolders(coinType, signal, { limit: 1, insights: true, allTraders: true });
      if (page.coin_type !== coinType || !page.insights) throw new Error("Missing coin insights");
      return page.insights;
    },
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => poll ? pollInterval(60_000, query) : false,
  }, useAppQueryClient());
}

/**
 * Checks' New to Blast row. It reads once with the coin, so on a phone the answer is in before the
 * card is scrolled to and a row without a figure is gone before it is seen; it polls only while the
 * card's rows (`visible`) are in view, which stays true when the row itself is not drawn.
 */
export function BuyerCheck({ coinType, visible }: Readonly<{ coinType: string; visible: boolean }>) {
  const read = useCoinInsights(coinType, visible);
  return <BuyerMetric data={read.isSuccess ? read.data : null} settled={read.isFetched} />;
}

/** A ranking the server declined (too many trades, or out of time) is stated, never shown as an empty board. */
function traderMessage(read: ReturnType<typeof useCoinInsights>) {
  if (!read.isSuccess) return publicErrorMessage(read.error, "Traders unavailable.", "coin_insights_unavailable");
  return read.data.public_traders ? "" : "Not available right now.";
}

export const CoinTopTraders = coinPanel(TraderPanel, function useTraderPanel(coinType) {
  const read = useCoinInsights(coinType);
  // The viewer's own unnamed wallets read as the viewer, from the page's shared account only.
  const account = useContext(SocialAccountContext)?.account;
  return {
    names: withOwnNames(new Map(), account), own: ownKeys(account),
    data: read.isSuccess ? read.data : null, pending: read.isPending, fetching: read.isFetching,
    message: traderMessage(read),
    retry: () => void read.refetch(),
  };
});
