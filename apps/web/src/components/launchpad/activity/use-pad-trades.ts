import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { EVERY_TRADE, factsOf, joinTrades, padTradesKnown, readTradePage, subscribePadTrades, TradesNotKept, withNewest, type PadTradeRow, type TradePage, type TradeSearch } from "./pad-trades.ts";
import type { TradeFacts } from "./trade-did.ts";

/** What a trade was to its wallet is worked out a moment after it, so each new trade is read for this many times. */
const READS = 3;
const READ_MS = 3_000, FAILED_MS = 15_000;

/** `head`: the newest trade the page knew when it was read, and how often it has been since. */
type Held = TradePage & Readonly<{ head: string | null; reads: number }>;

/** Whether blast-infra answers for the coin's trades. An older server is asked again after a while. */
export function useKeepsTrades(launchId: string | null | undefined): boolean {
  const known = useSyncExternalStore(subscribePadTrades, padTradesKnown, () => true);
  return known && !!launchId;
}

/**
 * The trades a search finds, newest first, page by page. Nothing is read again until the coin trades: `head`, the newest
 * trade on the page, whoever made it, says when.
 */
export function useTradePages(launchId: string | null | undefined, { sources, asked }: TradeSearch, { enabled, head, limit }: Readonly<{ enabled: boolean; head: string | null; limit: number }>) {
  const client = useAppQueryClient();
  const { getAccessToken, sessionIdentity } = useSocialViewer();
  const known = useKeepsTrades(launchId);
  const following = sources.some(source => source.following);
  const keyOf = (search: Pick<TradeSearch, "sources" | "asked">, viewer: string | null = null) => [...queryKeys.home.all, "pad-trades", launchId, search.sources, search.asked, limit, viewer];
  const queryKey = keyOf({ sources, asked }, following ? sessionIdentity ?? null : null);
  const read = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Held> => {
      const page = await readTradePage({ launchId: launchId!, signal, getAccessToken }, { sources, asked }, null, limit);
      const held = client.getQueryData<Held>(queryKey);
      return { ...withNewest(held, page), head, reads: !held ? READS : held.head === head ? held.reads + 1 : 1 };
    },
    enabled: enabled && known, staleTime: READ_MS, gcTime: 30_000, retry: false, structuralSharing: false,
    // The trades at hand stand in at once: the last search's, or the coin's latest.
    placeholderData: previous => previous ?? client.getQueryData<Held>(keyOf(EVERY_TRADE)),
    refetchInterval: ({ state: { data, error, dataUpdatedAt, errorUpdatedAt } }) => {
      if (error) return error instanceof TradesNotKept ? false : spreadMs(FAILED_MS, errorUpdatedAt);
      return data && (data.head !== head || data.reads < READS) ? spreadMs(READ_MS, dataUpdatedAt) : false;
    },
  }, client);
  const next = read.data?.next ?? null, scope = JSON.stringify(queryKey);
  const older = useMutation({
    mutationFn: ({ before }: { before: string; scope: string }) =>
      readTradePage({ launchId: launchId!, signal: AbortSignal.timeout(15_000), getAccessToken }, { sources, asked }, before, limit),
    onSuccess: (page, { before }) => client.setQueryData<Held>(queryKey, held =>
      held?.next === before ? { ...held, rows: joinTrades(held.rows, page.rows), next: page.next } : held),
  }, client);
  const mine = older.variables?.scope === scope;
  return {
    rows: read.data?.rows, /** They are another search's, until this one answers. */ standIn: read.isPlaceholderData, next: read.isPlaceholderData ? null : next, pending: read.isPending, error: read.error, retry: () => void read.refetch(),
    older: { pending: mine && older.isPending, failed: mine && older.isError, load: next && !read.isPlaceholderData ? () => older.mutate({ before: next, scope }) : undefined },
  };
}

export const TRADES_PAGE = 100;

/**
 * What the listed trades were to the wallets that made them. `oldest`: the last trade in view, as far back as anybody
 * looks. The read is the same for everyone on the coin.
 */
export function useTradeFacts(launchId: string | null | undefined, enabled: boolean, head: string | null, oldest: string | null, decimals: number | null) {
  const { rows, next, older } = useTradePages(launchId, EVERY_TRADE, { enabled: enabled && head !== null, head, limit: TRADES_PAGE });
  const last = rows?.at(-1)?.position;
  const behind = !!next && !!last && !!oldest && compareEventCursors(oldest, last) < 0 && !older.pending && !older.failed;
  const { load } = older;
  // The list moved past what is known: the load is an answer to that, once per page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (behind) load?.(); }, [behind, next]);
  return useMemo(() => {
    const byPosition = new Map<string, PadTradeRow>(), bySwap = new Map<string, PadTradeRow | null>();
    for (const row of rows ?? []) {
      byPosition.set(row.position, row);
      const swap = row.digest + row.side;
      // A transaction with two such trades cannot say which is meant.
      bySwap.set(swap, bySwap.has(swap) ? null : row);
    }
    return ({ position, digest, side }: Readonly<{ position: string; digest: string | null; side: "buy" | "sell" }>): TradeFacts | null => {
      const row = byPosition.get(position) ?? bySwap.get(digest + side);
      return row ? factsOf(row, decimals) : null;
    };
  }, [rows, decimals]);
}
