"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { Loadable } from "#web/lib/query/seed.ts";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { openProfileTool } from "#web/components/social/profile/profile-tool.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListNote, ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinResults, SaleRow, TradeStats } from "#web/components/blast-ui/blocks/profile/TradeResults.tsx";
import styles from "#web/components/blast-ui/blocks/profile/TradeResults.module.css";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { profileSales } from "#web/components/social/profile/profile-sales.ts";

function useSales(callsign: string, enabled: boolean) {
  return useInfiniteQuery({
    enabled,
    queryKey: queryKeys.profiles.read(callsign, "sales"),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => profileSales(callsign, pageParam, signal),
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
  return <section className={styles.sales}>
    <h2>Sales</h2>
    {rows.map(sale => <SaleRow key={sale.position} sale={sale} nowMs={asOf} />)}
    {query.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>{query.isFetchNextPageError ? "Retry" : "Show more"}</KitButton>
    </ProfileListEnd> : null}
  </section>;
}

export default function ProfileTrades({ callsign, nowMs, own, shared, hidden, pnl }: Readonly<{
  callsign: string; nowMs: number; own: boolean; shared: boolean; hidden: boolean; pnl: Loadable<SocialPnl>;
}>) {
  const query = useSales(callsign, shared && !hidden);
  if (hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  return <>
    {shared && query.isSuccess ? <TradeStats scores={query.data.pages[0]?.wallets ?? []} /> : null}
    {pnl.status === "ready" ? <CoinResults pnl={pnl.value} callsign={callsign} own={own} /> : null}
    {shared ? <Sales query={query} nowMs={nowMs} /> : (
      <EmptyState icon={<HelmetMark />} title="Your sales are private" action={
        <KitButtonLink size="sm" id="profile-sales-history" href="#history" onClick={openProfileTool}>View history</KitButtonLink>
      } />
    )}
  </>;
}
