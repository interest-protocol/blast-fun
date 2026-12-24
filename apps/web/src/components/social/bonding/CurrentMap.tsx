"use client";

import { useQuery } from "@tanstack/react-query";
import { HOME_HOLDERS_MAX } from "@blast/core/web/contracts/coin-market.ts";
import { countsHolders } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CurrentHolderMap } from "#web/components/blast-ui/blocks/coin/DistributionMap.tsx";
import { COUNTING_HOLDERS } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";

/** Mounted only on the visible map after both history reads return not found. */
export function CurrentMap({ coinType, units }: Readonly<{ coinType: string; units: LinkedUnits }>) {
  const read = useQuery({
    queryKey: [...queryKeys.home.all, "map-balances", coinType, HOME_HOLDERS_MAX],
    queryFn: async ({ signal }) => {
      const page = await fetchCoinHolders(coinType, signal, { limit: HOME_HOLDERS_MAX });
      if (page.coin_type !== coinType) throw new Error("Holders unavailable");
      return page;
    },
    gcTime: 0,
    retry: false,
    refetchInterval: query => pollInterval(60_000, query),
  }, useAppQueryClient());
  if (read.isError) return <EmptyState role="alert" title="Holders couldn’t load"
    action={<KitButton onClick={() => void read.refetch()}>Retry</KitButton>} />;
  if (!read.data) return <SkeletonRegion label="Loading holders"><SkeletonText>Top holders</SkeletonText></SkeletonRegion>;
  if (!read.data.holders.length && countsHolders(coinType)) return <EmptyState title={COUNTING_HOLDERS} />;
  return <CurrentHolderMap holders={read.data.holders} units={{ ...units, decimals: read.data.decimals ?? units.decimals }} />;
}
