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
import { fetchReceiptBundle, fetchRoutedTrades, fetchWalletTrades, routedWindow } from "#web/components/social/profile/wallet-trades.ts";

import { clearHistory, joinHistory, reserveHistoryRead } from "#web/components/social/profile/route-history.ts";
import { WalletRouteLoader } from "./WalletRouteLoader.tsx";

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
  const manual = useRef<string | undefined>(undefined);
  const routes = useInfiniteQuery({
    ...paging,
    enabled: combined,
    initialData: seed?.routes ? { pages: [seed.routes], pageParams: [null] } : undefined,
    queryKey: routeKey,
    refetchOnMount: false,
    networkMode: "always",
    queryFn: async ({ pageParam, signal }) => {
      if (cut) await reserveHistoryRead(starts.current, signal);
      try {
        if (month && cut && !pageParam && manual.current !== address + "." + cut) {
          const bundle = await fetchReceiptBundle(address, cut, signal);
          signal.throwIfAborted();
          return bundle;
        }
        const page = await fetchRoutedTrades(address, pageParam, signal, cut);
        signal.throwIfAborted();
        return joinHistory(client, pageParam, page);
      } catch (error) {
        if (hidden(error)) clearHistory(client);
        throw error;
      }
    },
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  const cancel = () => { void client.cancelQueries({ queryKey: routeKey, exact: true }); };
  function retrySwaps() {
    // Older servers and malformed bundles still allow a user-started single page.
    if (month && cut) manual.current = address + "." + cut;
    void routes.refetch();
  }
  return { direct, routes, combined, cancel, retrySwaps, directHidden: hidden(direct.error), routeHidden: hidden(routes.error) };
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
  const head = routes.data?.pages[0];
  const indexed = head && "indexedPages" in head && typeof head.indexedPages === "number" ? head.indexedPages : undefined;
  return { groups, more, older, waiting, routed, indexed };
}

function ReceiptStatus({ direct, routes, combined, retrySwaps, directHidden, routeHidden }: Sources) {
  return <>
    {directHidden && <p className={research.note}>Trade history unavailable.</p>}
    {combined && routeHidden && <p className={research.note}>Swap history unavailable.</p>}
    {!directHidden && direct.isError && !direct.data && <ProfileListEnd>Blast trades unavailable. <KitButton size="sm" onClick={() => void direct.refetch()}>Retry trades</KitButton></ProfileListEnd>}
    {combined && !routeHidden && routes.isError && !routes.data && <ProfileListEnd>Swap history unavailable. <KitButton size="sm" onClick={retrySwaps}>Retry swaps</KitButton></ProfileListEnd>}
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

function RouteCoverage({ routed, groups, indexed }: Pick<ReturnType<typeof receiptWindow>, "routed" | "groups"> & { indexed?: number }) {
  if (!routed.checked && !routed.stalled && !routed.reachedStart && !routed.skipped) return null;
  return <div className={research.proof}>
    <KitPopover>
      <KitPopoverTrigger render={<IconButton size="sm" hit aria-label="Swap coverage"><InfoIcon /></IconButton>} />
      <KitPopoverNote label="Swap coverage" align="start">
        <div>One router · Outside PnL and holdings</div>
        {!!indexed && <div>Includes saved receipts</div>}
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

function OlderTrades({ direct, pin }: Readonly<{ direct: Sources["direct"]; pin: Props["pin"] }>) {
  return <ProfileListEnd>
    <KitButton size="sm" loading={direct.isFetchingNextPage} loadingLabel="Loading older trades"
      disabled={direct.isFetching} onClick={() => { pin?.(); void direct.fetchNextPage(); }}>
      {direct.isFetchNextPageError ? "Retry older trades" : "Older trades"}
    </KitButton>
  </ProfileListEnd>;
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
  const { groups, more, older, waiting, routed, indexed } = receiptWindow(queries, props);
  const listKey = [address, source, props.cut, props.start, props.end, queries.directHidden, queries.routeHidden].join(".");
  const loaded = receiptsLoaded(queries, waiting);
  return <>
    <ReceiptList preview={!!props.seed} scope={listKey} icons={props.icons} groups={groups} address={address} source={picker} more={!loaded || more || older}>
      {waiting && <PendingReceipts hasTrades={groups.length > 0} label={direct.isPending ? "Loading trades" : "Checking swap receipts"} />}
      <ReceiptStatus {...queries} />
      {combined && !queries.routeHidden && routes.data && <div className={research.routeTools}>
        {older && <RoutePages queries={queries} scope={props} />}
        <RouteCoverage indexed={indexed} routed={routed} groups={groups} />
      </div>}
    </ReceiptList>
    {loaded && !groups.length && <EmptyReceipts combined={combined} more={more || older} routed={routed} />}
    {more && <OlderTrades direct={direct} pin={props.pin} />}
  </>;
}
