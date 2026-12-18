"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { Loadable } from "#web/lib/query/seed.ts";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { openProfileTool } from "#web/components/social/profile/profile-tool.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListNote, ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinResults, SaleRow, TradeStats, SaleGraph } from "#web/components/blast-ui/blocks/profile/TradeResults.tsx";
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
  const action = history.isFetching ? "Loading chart…" : history.isError ? "Retry chart" : "Show chart";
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
    retry: false,
  }, useAppQueryClient());
}

function Sales({ query, nowMs }: Readonly<{ query: ReturnType<typeof useSales>; nowMs: number }>) {
  const now = useNow(nowMs, 30_000);
  if (query.isPending) return <ProfileListNote>Reading sales…</ProfileListNote>;
  if (query.isError && !query.data) return <ProfileListEnd>Sales unavailable.
    <KitButton size="sm" onClick={() => void query.refetch()}>Retry</KitButton>
  </ProfileListEnd>;
  const asOf = Math.max(now, query.data.pages[0]?.asOfMs ?? now);
  const rows = query.data.pages.flatMap(page => page.trades);
  if (!rows.length && !query.hasNextPage) return <EmptyState icon={<HelmetMark />} title="No public sales yet">Sales appear here when the purchase cost is known.</EmptyState>;
  return <section aria-label="Sales">
    <div className={styles.feed}>
      {rows.map((sale, index) => <SaleRow key={sale.position} sale={sale} nowMs={asOf}
        chart={<SaleHistory coin={sale.coin} symbol={sale.symbol} at={sale.timestampMs} eager={index < 2} />} />)}
    </div>
    {query.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>{query.isFetchNextPageError ? "Retry" : "Show more"}</KitButton>
    </ProfileListEnd> : null}
  </section>;
}

export default function ProfileTrades({ callsign, nowMs, own, shared, hidden, pnl }: Readonly<{
  callsign: string; nowMs: number; own: boolean; shared: boolean; hidden: boolean; pnl: Loadable<SocialPnl>;
}>) {
  const query = useSales({ key: queryKeys.profiles.read(callsign, "sales"), read: (before, signal) => profileSales(callsign, before, signal) }, shared && !hidden);
  if (hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  return <>
    {shared && query.isSuccess ? <TradeStats scores={query.data.pages[0]?.wallets ?? []} /> : null}
    {shared ? <Sales query={query} nowMs={nowMs} /> : (
      <EmptyState icon={<HelmetMark />} title="Your sales are private" action={
        <KitButtonLink size="sm" id="profile-sales-history" href="#history" onClick={openProfileTool}>View history</KitButtonLink>
      } />
    )}
    {own && pnl.status === "ready" ? <CoinResults pnl={pnl.value} callsign={callsign} own /> : null}
  </>;
}

/** A wallet page's sales and its counts: the profile's list, read by address. */
export function WalletTrades({ address, nowMs }: Readonly<{ address: string; nowMs: number }>) {
  const query = useSales({ key: queryKeys.wallets.read(address, "sales"), read: (before, signal) => walletSales(address, before, signal) }, true);
  return <>
    {query.isSuccess ? <TradeStats scores={query.data.pages[0]?.wallets ?? []} /> : null}
    <Sales query={query} nowMs={nowMs} />
  </>;
}
