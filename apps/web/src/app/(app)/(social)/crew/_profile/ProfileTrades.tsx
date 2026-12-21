"use client";

import { TradeCardButton } from "#web/components/blast-ui/blocks/leaderboard/TradeCardButton.tsx";
import { SaleHourContext } from "#web/components/blast-ui/blocks/leaderboard/card-session.ts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { SaleRow, TradeStats, SaleGraph } from "#web/components/blast-ui/blocks/profile/TradeResults.tsx";
import styles from "#web/components/blast-ui/blocks/profile/TradeResults.module.css";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { profileSales, walletSales } from "#web/components/social/profile/profile-sales.ts";
import { saleHour, saleHourEnd } from "#web/components/social/profile/sale-hour.ts";

function SaleHistory({ coin, symbol, at, eager }: Readonly<{ coin: string; symbol: string; at: number; eager: boolean }>) {
  const end = saleHourEnd(at);
  const history = useQuery({
    queryKey: queryKeys.profiles.saleHour(coin, end),
    queryFn: ({ signal }) => saleHour(coin, end, signal),
    enabled: eager,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  }, useAppQueryClient());
  if (history.isFetching && history.data === undefined) {
    return <SkeletonRegion className={styles.replay} label={`Loading ${symbol} chart`}>
      <SkeletonBox className={styles.pendingChart} />
    </SkeletonRegion>;
  }
  const action = history.isError ? "Retry chart" : "Show chart";
  return <SaleGraph points={history.data} symbol={symbol} action={action}
    request={history.isFetching ? undefined : () => void history.refetch()} />;
}

type SalesRead = Readonly<{ key: readonly unknown[]; read: (before: string | null, signal: AbortSignal) => ReturnType<typeof profileSales> }>;

function useSales({ key, read }: SalesRead, enabled: boolean) {
  return useInfiniteQuery({
    enabled,
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => read(pageParam, signal),
    getNextPageParam: page => page.next,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  }, useAppQueryClient());
}

export function SalesSkeleton() {
  return <SkeletonRows label="Loading sales" count={2} className={styles.feed} rowClassName={styles.ticket}>
    <SkeletonBox className={styles.pendingSale} />
    <div className={styles.receipt}>
      <SkeletonText>Sale date and venue</SkeletonText>
      <SkeletonText>Purchase cost</SkeletonText>
      <SkeletonText>Proceeds</SkeletonText>
    </div>
  </SkeletonRows>;
}

function Sales({ query, nowMs, avatar, first }: Readonly<{ first?: FirstPage; avatar?: string | null; query: ReturnType<typeof useSales>; nowMs: number }>) {
  const now = useNow(nowMs, 30_000);
  if (query.isPending) return <SalesSkeleton />;
  if (query.isError && !query.data) return <ProfileListEnd>Sales unavailable.
    <KitButton size="sm" onClick={() => void query.refetch()}>Retry</KitButton>
  </ProfileListEnd>;
  const pages = first ? [first, ...query.data.pages.slice(1)] : query.data.pages;
  const asOf = Math.max(now, pages[0]?.asOfMs ?? now);
  const rows = pages.flatMap(page => page.trades);
  if (!rows.length && !query.hasNextPage) return <EmptyState icon={<HelmetMark />} title="No public sales yet">Sales appear here when the purchase cost is known.</EmptyState>;
  return <section aria-label="Sales">
    <SaleHourContext.Provider value={saleHour}>
    <div className={styles.feed}>
      {rows.map((sale, index) => <SaleRow key={sale.position} sale={sale} nowMs={asOf}
        card={sale.wallet === null && sale.callsign ? <TradeCardButton t={sale} p={{
          callsign: sale.callsign, avatarUrl: avatar ?? sale.avatarUrl, wallet: null, rank: 0, pnlUsd: null,
        }} /> : null}
        chart={<SaleHistory coin={sale.coin} symbol={sale.symbol} at={sale.timestampMs} eager={index < 2} />} />)}
    </div>
    </SaleHourContext.Provider>
    {query.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} loading={query.isFetchingNextPage} loadingLabel="Loading more sales" onClick={() => void query.fetchNextPage()}>{query.isFetchNextPageError ? "Retry" : "Show more"}</KitButton>
    </ProfileListEnd> : null}
  </section>;
}

/** Refresh attribution on the first page only. Never replay a long sales cursor on a timer. */
export function useProfileSales(callsign: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.profiles.read(callsign, "sales"),
    queryFn: ({ signal }) => profileSales(callsign, null, signal),
    enabled, gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
  }, useAppQueryClient());
}

type FirstPage = Awaited<ReturnType<typeof profileSales>>;

function AccountSales({ callsign, first, avatar, nowMs }: Readonly<{
  callsign: string; first: FirstPage; avatar?: string | null; nowMs: number;
}>) {
  const query = useSales({
    key: [...queryKeys.profiles.read(callsign, "sales"), "pages", first.next],
    read: (before, signal) => before === null ? Promise.resolve(first) : profileSales(callsign, before, signal),
  }, true);
  return <>
    <TradeStats scores={first.wallets} />
    <Sales query={query} first={first} nowMs={nowMs} avatar={avatar} />
  </>;
}

export function ProfileSales({ callsign, query, avatar, nowMs }: Readonly<{
  callsign: string; query: ReturnType<typeof useProfileSales>; avatar?: string | null; nowMs: number;
}>) {
  if (query.isError) return <KitButton size="sm" onClick={() => void query.refetch()}>Retry sales</KitButton>;
  if (!query.isSuccess || !query.isFetchedAfterMount) return <SalesSkeleton />;
  return <AccountSales callsign={callsign} first={query.data} nowMs={nowMs} avatar={avatar} />;
}

/** A wallet page's sales and its counts: the profile's list, read by address. */
export function WalletTrades({ address, nowMs }: Readonly<{ address: string; nowMs: number }>) {
  const query = useSales({ key: queryKeys.wallets.read(address, "sales"), read: (before, signal) => walletSales(address, before, signal) }, true);
  return <>
    {query.isSuccess && <TradeStats scores={query.data.pages[0]?.wallets ?? []} />}
    <Sales query={query} nowMs={nowMs} />
  </>;
}
