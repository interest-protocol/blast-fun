"use client";

import { useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { TradeList } from "#web/components/blast-ui/blocks/profile/TradeList.tsx";
import { matchingTrades, receiptRows } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import { receiptTimeline } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { reserveHistoryRead } from "#web/components/social/profile/route-history.ts";
import { useSaleResults } from "#web/components/social/profile/use-trade-feed.ts";
import type { ReceiptSeed } from "#web/components/social/profile/wallet-snapshot.ts";
import { fetchRoutedTrades, fetchWalletTrades, routedWindow } from "#web/components/social/profile/wallet-trades.ts";
import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { readsOn } from "#web/components/blast-ui/reads-on.ts";
import { useTradeFilter } from "./ProfileTrades.tsx";

type Sync = Pick<SocialPnl["wallet_sync"], "checkpoint" | "as_of_ms">;
/** The point on chain a list is read to. */
type Cut = Readonly<{ checkpoint: string; at: number }>;

const paging = {
  initialPageParam: null as string | null,
  retry: false,
  staleTime: Infinity,
  gcTime: 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};

const cutOf = (sync: Sync | undefined): Cut | undefined =>
  sync?.checkpoint && sync.as_of_ms ? { checkpoint: sync.checkpoint, at: sync.as_of_ms } : undefined;

/**
 * New trades join each minute, as the wallet is read again. Once a reader goes past the first page
 * the list keeps its point on chain, so nothing slips down under them.
 */
function useCut(sync: Sync | undefined) {
  const latest = cutOf(sync);
  const [cut, move] = useState(latest);
  const [reading, setReading] = useState(false);
  if (latest && (!cut || (!reading && latest.at - cut.at >= 60_000))) move(latest);
  // Swaps are a slow read of the chain itself: one point for the visit.
  const [swaps, setSwaps] = useState(latest);
  if (latest && !swaps) setSwaps(latest);
  return { cut, swaps, pin: () => setReading(true) };
}

type Props = Readonly<{
  address: string;
  /** How far the wallet's record is read. Without it the list is Blast's own trades, to now. */
  sync?: Sync;
  /** The server's first page of each, read to `sync`. */
  seed?: ReceiptSeed;
  icons?: ReadonlyMap<string, string | null>;
  nowMs: number;
}>;

/** The server's first page of each, only for the same wallet read to the same point on chain. */
function seedAt({ address, seed }: Props, cut: Cut | undefined, swaps: Cut | undefined) {
  const { direct, routes } = seed ?? {};
  const receipts = direct && direct.address === address && direct.receipts_through === cut?.checkpoint && direct.market_through === cut.checkpoint ? direct : null;
  const routed = routes && routes.address === address && "through" in routes && String(routes.through) === swaps?.checkpoint ? routes : null;
  return {
    direct: receipts ? { pages: [receipts], pageParams: [null] } : undefined,
    routes: routed ? { pages: [routed], pageParams: [null] } : undefined,
  };
}

function useReceipts(props: Props, cut: Cut | undefined, swaps: Cut | undefined) {
  const { address } = props;
  const client = useAppQueryClient();
  const seeded = seedAt(props, cut, swaps);
  const key = queryKeys.wallets.read(address, "trades");
  const direct = useInfiniteQuery({
    ...paging,
    initialData: seeded.direct,
    placeholderData: keepPreviousData,
    queryKey: cut ? [...key, cut.checkpoint] : key,
    queryFn: ({ pageParam, signal }) => fetchWalletTrades(address, pageParam, signal, cut?.checkpoint),
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  const starts = useRef<number[]>([]);
  const routes = useInfiniteQuery({
    ...paging,
    enabled: !!swaps,
    initialData: seeded.routes,
    queryKey: [...queryKeys.wallets.read(address, "routed-trades"), swaps?.checkpoint ?? "latest"],
    refetchOnMount: false,
    networkMode: "always",
    queryFn: async ({ pageParam, signal }) => {
      await reserveHistoryRead(starts.current, signal);
      return fetchRoutedTrades(address, pageParam, signal, swaps?.checkpoint);
    },
    getNextPageParam: (page, _pages, _param, params) => page.next && !params.includes(page.next) ? page.next : null,
  }, client);
  return { direct, routes, directHidden: refused(direct.error), routeHidden: refused(routes.error) };
}

/** Nothing here is public. It outranks an answer the browser still holds. */
function refused(error: unknown) {
  return error instanceof PublicError && error.httpStatus === 404;
}

type Sources = ReturnType<typeof useReceipts>;

function receiptWindow({ direct, routes, directHidden, routeHidden }: Sources, swaps: Cut | undefined) {
  const routed = routedWindow(swaps && !routeHidden ? routes.data?.pages ?? [] : [], null, swaps?.at, swaps?.checkpoint);
  const fills = directHidden ? [] : direct.data?.pages.flatMap(page => page.trades) ?? [];
  const groups = receiptTimeline(fills, routed.trades);
  const more = !directHidden && direct.hasNextPage;
  const older = routed.more && routes.hasNextPage;
  const waiting = direct.isPending || (!!swaps && routes.isPending);
  // Advance the stream whose unread trades might appear first. Keep
  // older rows buffered so a busy coin cannot push them down mid-scroll.
  const blastEdge = more ? Number(fills.at(-1)?.timestamp_ms ?? Infinity) : -Infinity;
  const lastSwap = routed.trades.at(-1);
  const swapEdge = older ? lastSwap ? Date.parse(lastSwap.timestamp) : Infinity : -Infinity;
  const next = older && (!more || swapEdge > blastEdge) ? routes : direct;
  const edge = Math.max(blastEdge, swapEdge);
  return { groups: waiting ? [] : groups.filter(group => group.time >= edge), more: more || older, waiting, routed, next };
}

/** Says when the list is not the whole story, and offers the read again. */
function missing({ direct, routes, directHidden, routeHidden }: Sources, { routed }: ReturnType<typeof receiptWindow>) {
  if (directHidden || (direct.isError && !direct.data)) return { text: "Blast trades are missing.", retry: directHidden ? undefined : direct.refetch };
  if (routes.isError && !routes.data && !routeHidden) return { text: "Swaps from other apps are missing.", retry: routes.refetch };
  if (routeHidden || routed.stalled || routed.skipped > 0) return { text: "Some swaps from other apps are missing." };
  return null;
}

type Gap = ReturnType<typeof missing>;

/** Nothing to list: it could not be read, nothing matches the search, or there is nothing yet. */
function NoTrades({ sources: { direct, directHidden }, searching, more, gap }: Readonly<{ sources: Sources; searching: boolean; more: boolean; gap: Gap }>) {
  if (searching) return <NoMatches what="trades" />;
  if (directHidden) return <ActivityError title="Trades could not load" />;
  if (direct.isError && !direct.data) return <ActivityError title="Trades could not load" retry={() => void direct.refetch()} />;
  // An older page failed: the end of the list offers it again.
  if (more && !gap) return <ActivityError title="Trades could not load" />;
  return gap ? <ActivityError title={gap.text} retry={gap.retry && (() => void gap.retry?.())} /> : <EmptyActivity title="No trades yet" />;
}

/** Under the last row: what is missing from the rows above, and the next page. */
function endOf({ more, waiting, next }: ReturnType<typeof receiptWindow>, gap: Gap, pin: () => void) {
  if (waiting || !(gap || more)) return undefined;
  return <>
    {gap ? <span>{gap.text}</span> : null}
    {gap?.retry ? <KitButton size="sm" variant="line" onClick={() => void gap.retry?.()}>Try again</KitButton> : null}
    {more ? <MoreRows query={next} onGrow={pin} /> : null}
  </>;
}

/** One wallet's trades: its fills on Blast, and its swaps through the router, as one list. */
export function WalletHistory(props: Props) {
  const { address, icons, nowMs, sync } = props;
  const { cut, swaps, pin } = useCut(sync);
  const sources = useReceipts(props, cut, swaps);
  const window = receiptWindow(sources, swaps);
  const { groups, waiting } = window;
  const rows = receiptRows(groups, address, icons);
  const results = useSaleResults([address], !waiting, rows);
  const now = useNow(nowMs, 30_000);
  const { view, query, active, search, filter } = useTradeFilter(!waiting);
  const gap = missing(sources, window);
  return <TradeList rows={matchingTrades(rows, view, query)} results={results} nowMs={now} pending={waiting || (!rows.length && window.more && !gap && readsOn(window.next))} search={search} filter={filter}
    empty={<NoTrades gap={gap} more={window.more} searching={active && rows.length > 0} sources={sources} />} end={endOf(window, rows.length ? gap : null, pin)} />;
}
