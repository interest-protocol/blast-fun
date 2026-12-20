"use client";

import { useRef, useState } from "react";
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
import { fetchRoutedTrades, fetchWalletTrades, routedWindow } from "#web/components/social/profile/wallet-trades.ts";

import { reserveHistoryRead } from "#web/components/social/profile/route-history.ts";
import { WalletRouteLoader } from "./WalletRouteLoader.tsx";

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
  const routeKey = [...queryKeys.wallets.read(address, "routed-trades"), cut ?? "latest"];
  const starts = useRef<number[]>([]);
  const routes = useInfiniteQuery({
    ...paging,
    enabled: combined,
    queryKey: routeKey,
    refetchOnMount: false,
    networkMode: "always",
    queryFn: async ({ pageParam, signal }) => {
      if (cut) await reserveHistoryRead(starts.current, signal);
      return fetchRoutedTrades(address, pageParam, signal, cut);
    },
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  const cancel = () => { void client.cancelQueries({ queryKey: routeKey, exact: true }); };
  return { direct, routes, combined, cancel, directHidden: hidden(direct.error), routeHidden: hidden(routes.error) };
}

function hidden(error: unknown) {
  return error instanceof PublicError && error.httpStatus === 404;
}

type Sources = ReturnType<typeof useReceipts>;

function receiptWindow({ direct, routes, combined, directHidden, routeHidden }: Sources, { start, end, cut }: Props) {
  const pages = combined && !routeHidden ? routes.data?.pages ?? [] : [];
  const routed = routedWindow(pages, start, end, cut);
  const fills = directHidden ? [] : direct.data?.pages.flatMap(page => page.trades) ?? [];
  const within = (time: number) => (start == null || time > start) && (end == null || time <= end);
  const groups = receiptTimeline(fills.filter(fill => within(Number(fill.timestamp_ms))), routed.trades);
  const more = !directHidden && direct.hasNextPage && (start == null || Number(fills.at(-1)?.timestamp_ms) > start);
  const older = routed.more && routes.hasNextPage;
  const waiting = direct.isPending || (combined && routes.isPending);
  return { groups, more, older, waiting, routed };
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

function RoutePages({ queries, scope }: Readonly<{ queries: Sources; scope: Props }>) {
  const { routes } = queries;
  async function next() {
    const result = await routes.fetchNextPage({ cancelRefetch: false });
    if (!result.isError) return result.data?.pages;
    return undefined;
  }
  return <WalletRouteLoader key={[scope.address, scope.cut, scope.start, scope.end].join(".")}
    pin={scope.pin} pages={routes.data?.pages ?? []} start={scope.start} end={scope.end}
    busy={routes.isFetching} failed={routes.isFetchNextPageError} next={next} cancel={queries.cancel} />;
}

function RouteCoverage({ routed }: Readonly<{ routed: ReturnType<typeof routedWindow> }>) {
  if (!routed.checked && !routed.stalled) return null;
  return <div className={research.note}>
    <div>{routed.trades.length} routed · {routed.external} delivered elsewhere</div>
    {(routed.unknown > 0 || routed.extra > 0) && <div>{routed.unknown} recipient unknown · {routed.extra} with extra credits</div>}
    <div>{routed.checked} events checked · {routed.skipped} skipped{routed.outside > 0 && ` · ${routed.outside} outside cutoff`}</div>
    {routed.stalled && <div>History incomplete. The last page repeated.</div>}
    {routed.reachedStart && <div>Reached the start of this period.</div>}
  </div>;
}

function OlderTrades({ direct, pin }: Readonly<{ direct: Sources["direct"]; pin: Props["pin"] }>) {
  return <ProfileListEnd>
    <KitButton size="sm" disabled={direct.isFetching} onClick={() => { pin?.(); void direct.fetchNextPage(); }}>
      {direct.isFetchNextPageError ? "Retry older trades" : direct.isFetchingNextPage ? "Loading…" : "Older trades"}
    </KitButton>
  </ProfileListEnd>;
}

export function WalletHistory(props: Props) {
  const { address } = props;
  const [source, setSource] = useState<(typeof sources)[number]["value"]>("blast");
  const queries = useReceipts(props, source === "combined");
  const { direct, routes, combined } = queries;
  const { groups, more, older, waiting, routed } = receiptWindow(queries, props);
  const loaded = !waiting && direct.isSuccess && (!combined || routes.isSuccess);
  return <>
    <Seg aria-label="Trade source" className={toolbar.control} items={sources} fit value={source} onValueChange={value => { props.pin?.(); setSource(value); }} />
    {combined && <ProfileListNote inline>One Sui router · Excluded from holdings and PnL.</ProfileListNote>}
    <ReceiptStatus {...queries} />
    {combined && <RouteCoverage routed={routed} />}
    {older && <RoutePages queries={queries} scope={props} />}
    <LoadedReceipts address={address} groups={groups} combined={combined} more={more || older} loaded={loaded} />
    {more && <OlderTrades direct={direct} pin={props.pin} />}
  </>;
}


function LoadedReceipts({ address, groups, more, loaded, combined }: Readonly<{
  address: string; groups: ReturnType<typeof receiptTimeline>; more: boolean; loaded: boolean; combined: boolean;
}>) {
  if (!groups.length) return loaded ? <p className={research.note}>
    {combined ? "No matching trades in the receipts loaded." : "No indexed Blast buys or sells in this period. Check routed swaps for other deliveries."}
  </p> : null;
  return <>
    <ProfileListNote inline>{groups.length} {groups.length === 1 ? "receipt" : "receipts"} loaded{more ? " · More history available" : ""}</ProfileListNote>
    {combined && <p className={research.note}>{loadedGas(groups)}</p>}
    <ReceiptList key={combined ? "combined" : "blast"} groups={groups} address={address} />
  </>;
}
