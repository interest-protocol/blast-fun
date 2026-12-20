"use client";

import { useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useInfiniteQuery } from "@tanstack/react-query";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { RoutedFills, WalletFills } from "#web/components/blast-ui/blocks/profile/WalletFills.tsx";
import { fetchRoutedTrades, fetchWalletTrades, uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";

function BlastHistory({ address }: Readonly<{ address: string }>) {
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
    <ProfileListNote inline>For deliveries to other addresses, check Routed swaps.</ProfileListNote>
  </>;
}

function RoutedHistory({ address }: Readonly<{ address: string }>) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.wallets.read(address, "routed-trades"),
    queryFn: ({ pageParam, signal }) => fetchRoutedTrades(address, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, useAppQueryClient());
  if (query.error instanceof PublicError && query.error.httpStatus === 404) return <ProfileListNote>Trade history unavailable.</ProfileListNote>;
  if (!query.data) return query.isError
    ? <ProfileListEnd>Swap history unavailable. <KitButton size="sm" onClick={() => void query.refetch()}>Try again</KitButton></ProfileListEnd>
    : <ProfileListNote>Checking swap receipts…</ProfileListNote>;
  const pages = query.data.pages;
  const rows = uniqueReceipts(pages);
  const skipped = pages.reduce((count, page) => count + page.skipped, 0);
  return <>
    <ProfileListNote inline>One Sui router · May overlap Blast trades. These receipts don’t change Blast PnL.</ProfileListNote>
    {rows.length ? <RoutedFills trades={rows} /> : <ProfileListNote>No verified swaps in these receipts.</ProfileListNote>}
    {!!skipped && <ProfileListNote inline>{skipped} unmatched or duplicate {skipped === 1 ? "event" : "events"} skipped.</ProfileListNote>}
    {query.hasNextPage && <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
        {query.isFetchNextPageError ? "Retry older swaps" : query.isFetchingNextPage ? "Checking…" : "Older swaps"}
      </KitButton>
    </ProfileListEnd>}
  </>;
}

const sources = [{ value: "blast", label: "Blast" }, { value: "routed", label: "Routed swaps" }] as const;

export function WalletHistory({ address }: Readonly<{ address: string }>) {
  const [source, setSource] = useState<(typeof sources)[number]["value"]>("blast");
  return <>
    <Seg aria-label="Trade source" className={toolbar.control} items={sources} fit value={source} onValueChange={setSource} />
    {source === "blast" ? <BlastHistory address={address} /> : <RoutedHistory address={address} />}
  </>;
}
