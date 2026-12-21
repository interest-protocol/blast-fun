"use client";

import type { ReceiptSeed } from "#web/components/social/profile/wallet-snapshot.ts";
import { useRef, useState } from "react";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HistoryIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { PendingStatus } from "#web/components/blast-ui/Skeleton.tsx";
import { ReceiptSkeleton } from "#web/components/blast-ui/blocks/profile/ReceiptSkeleton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { InfoIcon } from "#web/components/blast-ui/Icons.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import research from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useInfiniteQuery } from "@tanstack/react-query";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyActivity, ProfileListEnd } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { receiptTimeline, loadedGas } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import { ReceiptList } from "#web/components/blast-ui/blocks/profile/WalletFills.tsx";
import { fetchRoutedTrades, fetchWalletTrades, routedWindow } from "#web/components/social/profile/wallet-trades.ts";

import { reserveHistoryRead } from "#web/components/social/profile/route-history.ts";
import { useEndReached } from "#web/lib/use-end-reached.ts";

const sources = [{ value: "blast", label: "Blast" }, { value: "combined", label: "+ Swaps", "aria-label": "Blast + routed swaps" }] as const;
const paging = {
  initialPageParam: null as string | null,
  retry: false,
  staleTime: Infinity,
  gcTime: 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};

type Props = Readonly<{ seed?: ReceiptSeed; month?: boolean; icons?: ReadonlyMap<string, string | null>; pin?: () => void; address: string; cut?: string; start?: number | null; end?: number | null }>;

function useReceipts({ address, cut, month, seed }: Props, combined: boolean) {
  const client = useAppQueryClient();
  const key = queryKeys.wallets.read(address, "trades");
  const direct = useInfiniteQuery({
    ...paging,
    initialData: seed?.direct ? { pages: [seed.direct], pageParams: [null] } : undefined,
    queryKey: cut ? [...key, cut] : key,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, cut),
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  const routeKey = [...queryKeys.wallets.read(address, "routed-trades"), cut ?? "latest", month ? "month" : "page"];
  const starts = useRef<number[]>([]);
  const routes = useInfiniteQuery({
    ...paging,
    enabled: combined,
    initialData: seed?.routes ? { pages: [seed.routes], pageParams: [null] } : undefined,
    queryKey: routeKey,
    refetchOnMount: false,
    networkMode: "always",
    queryFn: async ({ pageParam, signal }) => {
      if (cut) await reserveHistoryRead(starts.current, signal);
      return fetchRoutedTrades(address, pageParam, signal, cut);
    },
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
  const routed = routedWindow(pages, start, end, cut);
  const fills = directHidden ? [] : direct.data?.pages.flatMap(page => page.trades) ?? [];
  const within = (time: number) => (start == null || time > start) && (end == null || time <= end);
  const groups = receiptTimeline(fills.filter(fill => within(Number(fill.timestamp_ms))), routed.trades);
  const more = !directHidden && direct.hasNextPage && (start == null || Number(fills.at(-1)?.timestamp_ms) > start);
  const older = routed.more && routes.hasNextPage;
  const waiting = direct.isPending || (combined && routes.isPending);
  // Advance the stream whose unread trades might appear first. Keep
  // older rows buffered so a busy coin cannot push them down mid-scroll.
  const blastEdge = more ? Number(fills.at(-1)?.timestamp_ms ?? Infinity) : -Infinity;
  const swapEdge = older ? Date.parse(routed.trades.at(-1)?.timestamp ?? "") : -Infinity;
  const next = older && (!more || !Number.isFinite(swapEdge) || swapEdge > blastEdge) ? routes : direct;
  const edge = Math.max(blastEdge, swapEdge);
  const visible = Number.isFinite(edge) ? groups.filter(group => group.time >= edge) : groups;
  return { groups: visible, more: more || older, waiting, routed, next };
}

function ReceiptStatus({ direct, routes, combined, directHidden, routeHidden }: Sources) {
  return <>
    {directHidden && <p className={research.note}>Trade history unavailable.</p>}
    {combined && routeHidden && <p className={research.note}>Swap history unavailable.</p>}
    {!directHidden && direct.isError && !direct.data && <ProfileListEnd>Blast trades unavailable. <KitButton size="sm" onClick={() => void direct.refetch()}>Retry trades</KitButton></ProfileListEnd>}
    {combined && !routeHidden && routes.isError && !routes.data && <ProfileListEnd>Swap history unavailable. <KitButton size="sm" onClick={() => void routes.refetch()}>Retry swaps</KitButton></ProfileListEnd>}
  </>;
}

function RouteCoverage({ routed, groups }: Pick<ReturnType<typeof receiptWindow>, "routed" | "groups">) {
  if (!routed.checked && !routed.stalled && !routed.reachedStart && !routed.skipped) return null;
  return <div className={research.proof}>
    <KitPopover>
      <KitPopoverTrigger render={<IconButton size="sm" hit aria-label="Swap coverage"><InfoIcon /></IconButton>} />
      <KitPopoverNote label="Swap coverage" align="start">
        <div>One router · Outside PnL and holdings</div>
        <div>{routed.trades.length} swaps · {routed.checked} checked</div>
        {routed.external > 0 && <div>{routed.external} delivered elsewhere</div>}
        {routed.unknown > 0 && <div>{routed.unknown} recipient unknown</div>}
        {routed.extra > 0 && <div>{routed.extra} extra credits</div>}
        {routed.outside > 0 && <div>{routed.outside} outside cutoff</div>}
        <div>{loadedGas(groups)}</div>
      </KitPopoverNote>
    </KitPopover>
    {routed.stalled && <span>History incomplete</span>}
    {routed.skipped > 0 && <span>{routed.skipped} skipped</span>}
    {routed.reachedStart && <span>Start reached</span>}
  </div>;
}

function ReceiptEnd({ next, pin }: Readonly<{ next: Sources["direct"] | Sources["routes"]; pin: Props["pin"] }>) {
  const grow = () => {
    pin?.();
    void next.fetchNextPage({ cancelRefetch: false });
  };
  const failed = next.isFetchNextPageError;
  const marker = useEndReached(next.isFetching || failed ? null : grow, next.data?.pages.length ?? 0, 480, undefined, true);
  // A sparse page or a coin filter can leave too few trades to scroll.
  return <div ref={marker}>
    <ProfileListEnd>
      <KitButton size="sm" loading={next.isFetchingNextPage} loadingLabel="Loading more trades"
        disabled={next.isFetching} onClick={grow}>{failed ? "Retry" : "Load more"}</KitButton>
    </ProfileListEnd>
  </div>;
}

function EmptyReceipts({ combined, more, routed }: Readonly<{
  combined: boolean; more: boolean; routed: ReturnType<typeof routedWindow>;
}>) {
  const partial = combined && (routed.stalled || routed.skipped > 0);
  const title = more ? "No matches yet"
    : partial ? "No matches in verified receipts"
    : combined ? "No matching receipts"
    : "No Blast trades this period";
  return more || partial
    ? <EmptyState icon={<HistoryIcon />} role="status" title={title} />
    : <EmptyActivity title={title} />;
}

function receiptsLoaded({ direct, routes, combined }: ReturnType<typeof useReceipts>, waiting: boolean) {
  return !waiting && direct.isSuccess && (!combined || routes.isSuccess);
}

function PendingReceipts({ label, hasTrades }: { label: string; hasTrades: boolean }) {
  return hasTrades ? <PendingStatus label={label} /> : <ReceiptSkeleton label={label} />;
}

function useSource(props: Props) {
  const [choice, setChoice] = useState<{ month?: boolean; value: (typeof sources)[number]["value"] }>();
  const source = choice && choice.month === props.month ? choice.value : props.month && props.cut ? "combined" : "blast";
  const picker = <Seg aria-label="Trade source" className={toolbar.control} items={sources} fit value={source}
    onValueChange={value => { props.pin?.(); setChoice({ month: props.month, value }); }} />;
  return { source, picker };
}

export function WalletHistory(props: Props) {
  const { address } = props;
  const { source, picker } = useSource(props);
  const queries = useReceipts(props, source === "combined");
  const { direct, routes, combined } = queries;
  const { groups, more, waiting, routed, next } = receiptWindow(queries, props);
  const listKey = [address, source, props.cut, props.start, props.end, queries.directHidden, queries.routeHidden].join(".");
  const loaded = receiptsLoaded(queries, waiting);
  return <>
    <ReceiptList scope={listKey} icons={props.icons} groups={groups} address={address} source={picker} more={!loaded || more}>
      {waiting && <PendingReceipts hasTrades={groups.length > 0} label={direct.isPending ? "Loading trades" : "Checking swap receipts"} />}
      <ReceiptStatus {...queries} />
      {combined && !queries.routeHidden && routes.data && <div className={research.routeTools}>
        <RouteCoverage routed={routed} groups={groups} />
      </div>}
    </ReceiptList>
    {loaded && !groups.length && <EmptyReceipts combined={combined} more={more} routed={routed} />}
    {more && !waiting && <ReceiptEnd key={listKey + (next === direct ? ".blast" : ".swaps")} next={next} pin={props.pin} />}
  </>;
}
