"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { Loadable } from "#web/lib/query/seed.ts";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListNote, ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinResults, SaleRow, TradeStats } from "#web/components/blast-ui/blocks/profile/TradeResults.tsx";
import styles from "#web/components/blast-ui/blocks/profile/TradeResults.module.css";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { profileSales } from "#web/components/social/profile/profile-sales.ts";

function Sales({ callsign, nowMs }: Readonly<{ callsign: string; nowMs: number }>) {
  const now = useNow(nowMs, 30_000);
  const query = useInfiniteQuery({
    queryKey: queryKeys.profiles.read(callsign, "sales"),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => profileSales(callsign, pageParam, signal),
    getNextPageParam: page => page.next,
    gcTime: 0,
    retry: false,
  }, useAppQueryClient());
  if (query.isPending) return <ProfileListNote>Reading sales…</ProfileListNote>;
  if (query.isError) return <ProfileListEnd>Sales unavailable.
    <KitButton size="sm" onClick={() => void query.refetch()}>Retry</KitButton>
  </ProfileListEnd>;
  const rows = query.data.pages.flatMap(page => page.trades);
  if (!rows.length && !query.hasNextPage) return <EmptyState icon={<HelmetMark />} title="No public sales yet">Sales appear here when the purchase cost is known.</EmptyState>;
  return <section className={styles.sales}>
    <h2>Sales</h2>
    <TradeStats scores={query.data.pages[0]?.wallets ?? []} />
    {rows.map(sale => <SaleRow key={sale.position} sale={sale} nowMs={now} />)}
    {query.hasNextPage ? <ProfileListEnd>
      <KitButton size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>Show more</KitButton>
    </ProfileListEnd> : null}
  </section>;
}

export default function ProfileTrades({ callsign, nowMs, own, shared, hidden, pnl }: Readonly<{
  callsign: string; nowMs: number; own: boolean; shared: boolean; hidden: boolean; pnl: Loadable<SocialPnl>;
}>) {
  if (hidden) return <ProfileListNote>Amounts hidden</ProfileListNote>;
  return <>
    {pnl.status === "ready" ? <CoinResults pnl={pnl.value} callsign={callsign} own={own} /> : null}
    {shared ? <Sales callsign={callsign} nowMs={nowMs} /> : (
      <EmptyState icon={<HelmetMark />} title="Your sales are private">Open History to see your transactions.</EmptyState>
    )}
  </>;
}
