"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { countsHolders } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { COUNTING_HOLDERS } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { linkedMaps } from "#web/components/blast-ui/blocks/coin/linked-maps-code.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useSure } from "#web/components/launchpad/activity/name-age.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";

function useMapHolders(coinType: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: [...queryKeys.home.all, "map-balances", coinType, HOME_HOLDERS_MAX],
    queryFn: async ({ signal }) => {
      const page = await fetchCoinHolders(coinType, signal, { limit: HOME_HOLDERS_MAX });
      if (page.coin_type !== coinType) throw new Error("Holders unavailable");
      return page;
    },
    // A reopened map asks again: the count can have ended meanwhile.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: query => enabled ? pollInterval(60_000, query) : false,
  }, useAppQueryClient());
}

/**
 * Whether a listed coin's first holder count still runs, or its holders are being read for the first time.
 * For a map whose links read brought none: until the count is in, that is the reason, not a failure.
 */
export function useCountingHolders(coinType: string, enabled: boolean): boolean {
  const asks = enabled && countsHolders(coinType);
  const read = useMapHolders(coinType, asks);
  return asks && (read.data ? !read.data.holders.length : read.isFetching && !read.isFetched);
}

/** Mounted on the visible map while the coin's holders are counted, or after both history reads return not found. */
export function CurrentMap({ coinType, units }: Readonly<{ coinType: string; units: LinkedUnits }>) {
  const hides = useHidesOwn(), read = useMapHolders(coinType, true), sure = useSure([read.dataUpdatedAt])(read.dataUpdatedAt);
  const { code: maps, failed } = linkedMaps.useCode();
  useEffect(() => { void linkedMaps.load(); }, []);
  if (read.isError || failed) return <EmptyState role="alert" title="Holders couldn’t load"
    action={<KitButton onClick={() => {
      if (failed) void linkedMaps.load();
      if (read.isError) void read.refetch();
    }}>Retry</KitButton>} />;
  // It names people beside what they hold, so one from before the tab was left or offline is not drawn.
  if (!read.data || !sure || !maps) return <SkeletonRegion label="Loading holders"><SkeletonText>Top holders</SkeletonText></SkeletonRegion>;
  if (!read.data.holders.length && countsHolders(coinType)) return <EmptyState title={COUNTING_HOLDERS} />;
  return <maps.CurrentHolderMap hides={hides} holders={read.data.holders} units={{ ...units, decimals: read.data.decimals ?? units.decimals }} />;
}
