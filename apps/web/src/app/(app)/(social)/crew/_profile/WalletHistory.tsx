"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { WalletFills } from "#web/components/blast-ui/blocks/profile/WalletFills.tsx";
import { fetchWalletTrades } from "#web/components/social/profile/wallet-trades.ts";

export function WalletHistory({ address }: Readonly<{ address: string }>) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.wallets.read(address, "trades"),
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    retry: false,
    staleTime: 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, useAppQueryClient());
  if (query.error instanceof PublicError && query.error.httpStatus === 404) return <ProfileListNote>Trade history unavailable.</ProfileListNote>;
  if (!query.data) return query.isError
    ? <ProfileListEnd>Trades unavailable. <KitButton size="sm" onClick={() => void query.refetch()}>Try again</KitButton></ProfileListEnd>
    : <ProfileListNote>Reading trades…</ProfileListNote>;
  const fills = query.data.pages.flatMap((page) => page.trades);
  return <>
    {fills.length ? <WalletFills trades={fills} /> : <ProfileListNote>No indexed Blast buys or sells for this address.</ProfileListNote>}
    {query.hasNextPage && <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
        {query.isFetchNextPageError ? "Retry older trades" : query.isFetchingNextPage ? "Loading…" : "Older trades"}
      </KitButton>
    </ProfileListEnd>}
    <ProfileListNote>Indexed Blast trades only. Swaps delivered to another address may be missing.</ProfileListNote>
  </>;
}
