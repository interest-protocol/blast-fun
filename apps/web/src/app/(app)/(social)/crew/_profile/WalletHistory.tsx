"use client";

import { useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useInfiniteQuery } from "@tanstack/react-query";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListEnd, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { receiptTimeline, loadedGas } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import { ReceiptList } from "#web/components/blast-ui/blocks/profile/WalletFills.tsx";
import { fetchRoutedTrades, fetchWalletTrades, uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";

const sources = [{ value: "blast", label: "Blast" }, { value: "combined", label: "+ Routed swaps" }] as const;
const paging = {
  initialPageParam: null as string | null,
  retry: false,
  staleTime: Infinity,
  gcTime: 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};

type Props = Readonly<{ pin?: () => void; address: string; cut?: string; start?: number | null; end?: number | null }>;

function useReceipts({ address, cut }: Props, combined: boolean) {
  const client = useAppQueryClient();
  const key = queryKeys.wallets.read(address, "trades");
  const direct = useInfiniteQuery({
    ...paging,
    queryKey: cut ? [...key, cut] : key,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, cut),
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  const routes = useInfiniteQuery({
    ...paging,
    enabled: combined,
    queryKey: [...queryKeys.wallets.read(address, "routed-trades"), cut ?? "latest"],
    queryFn: ({ pageParam, signal }) => fetchRoutedTrades(address, pageParam, signal),
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  return { direct, routes, combined, directHidden: hidden(direct.error), routeHidden: hidden(routes.error) };
}

function hidden(error: unknown) {
  return error instanceof PublicError && error.httpStatus === 404;
}

type Sources = ReturnType<typeof useReceipts>;

function receiptWindow({ direct, routes, combined, directHidden, routeHidden }: Sources, { start, end, cut }: Props) {
  const pages = combined && !routeHidden ? routes.data?.pages ?? [] : [];
  const skipped = pages.reduce((count, page) => count + page.skipped, 0);
  const fills = directHidden ? [] : direct.data?.pages.flatMap(page => page.trades) ?? [];
  const swaps = uniqueReceipts(pages);
  const within = (time: number) => (start == null || time > start) && (end == null || time <= end);
  const groups = receiptTimeline(fills.filter(fill => within(Number(fill.timestamp_ms))),
    swaps.filter(swap => within(Date.parse(swap.timestamp)) && (!cut || BigInt(swap.checkpoint) <= BigInt(cut))));
  const more = !directHidden && direct.hasNextPage && (start == null || Number(fills.at(-1)?.timestamp_ms) > start);
  const older = combined && !routeHidden && routes.hasNextPage;
  const waiting = direct.isPending || (combined && routes.isPending);
  return { groups, more, older, waiting, skipped };
}

function ReceiptStatus({ direct, routes, combined, directHidden, routeHidden }: Sources) {
  const waiting = direct.isPending || (combined && routes.isPending);
  return <>
    {waiting && <p className={research.note}>{direct.isPending ? "Reading trades…" : "Checking swap receipts…"}</p>}
    {directHidden && <p className={research.note}>Trade history unavailable.</p>}
    {combined && routeHidden && <p className={research.note}>Swap history unavailable.</p>}
    {!directHidden && direct.isError && !direct.data && <ProfileListEnd>Blast trades unavailable. <KitButton size="sm" onClick={() => void direct.refetch()}>Retry trades</KitButton></ProfileListEnd>}
    {combined && !routeHidden && routes.isError && !routes.data && <ProfileListEnd>Swap history unavailable. <KitButton size="sm" onClick={() => void routes.refetch()}>Retry swaps</KitButton></ProfileListEnd>}
  </>;
}

function OlderReceipts({ direct, routes, more, older, pin }: Sources & { pin?: () => void; more: boolean; older: boolean }) {
  return <>
    {more && <ProfileListEnd>
      <KitButton size="sm" disabled={direct.isFetching} onClick={() => { pin?.(); void direct.fetchNextPage(); }}>
        {direct.isFetchNextPageError ? "Retry older trades" : direct.isFetchingNextPage ? "Loading…" : "Older trades"}
      </KitButton>
    </ProfileListEnd>}
    {older && <ProfileListEnd>
      <KitButton size="sm" disabled={routes.isFetching} onClick={() => { pin?.(); void routes.fetchNextPage(); }}>
        {routes.isFetchNextPageError ? "Retry older swaps" : routes.isFetchingNextPage ? "Checking…" : "Older swaps"}
      </KitButton>
    </ProfileListEnd>}
  </>;
}

export function WalletHistory(props: Props) {
  const { address } = props;
  const [source, setSource] = useState<(typeof sources)[number]["value"]>("blast");
  const queries = useReceipts(props, source === "combined");
  const { direct, routes, combined } = queries;
  const { groups, more, older, waiting, skipped } = receiptWindow(queries, props);
  const loaded = !waiting && direct.isSuccess && (!combined || routes.isSuccess);
  return <>
    <Seg aria-label="Trade source" className={toolbar.control} items={sources} fit value={source} onValueChange={value => { props.pin?.(); setSource(value); }} />
    {combined && <ProfileListNote inline>One Sui router · Routes add evidence only. They don’t change Blast PnL.</ProfileListNote>}
    <ReceiptStatus {...queries} />
    {groups.length > 0 ? <>
      <ProfileListNote inline>{groups.length} {groups.length === 1 ? "receipt" : "receipts"} loaded{more || older ? " · More history available" : ""}</ProfileListNote>
      {combined && <p className={research.note}>{loadedGas(groups)}</p>}
      <ReceiptList groups={groups} address={address} />
    </> : loaded && <p className={research.note}>
      {combined ? "No matching trades in the receipts loaded." : "No indexed Blast buys or sells in this period. Check routed swaps for other deliveries."}
    </p>}
    {skipped > 0 && <ProfileListNote inline>{skipped} unmatched or duplicate events skipped.</ProfileListNote>}
    <OlderReceipts pin={props.pin} {...queries} more={more} older={older} />
  </>;
}
