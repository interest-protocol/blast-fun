import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { readerTurn } from "#web/components/social/page-reader.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { TooManyFollowed, useFollowingReader } from "./following-lists.ts";
import { EVERY_TRADE, factsOf, joinTrades, padTradesKnown, readTradePage, subscribePadTrades, TradesNotKept, withNewest, type PadTradeRow, type TradePage, type TradeSearch } from "./pad-trades.ts";
import type { TradeFacts } from "./trade-did.ts";

/** What a trade was to its wallet is worked out a moment after it, so each new trade is read for this many times. */
const READS = 3;
const READ_MS = 5_000, FAILED_MS = 15_000;

/** `head`: the newest trade the page knew when it was read, how often it has been since, and how many pages back it goes. */
type Held = TradePage & Readonly<{ head: string | null; reads: number; pages: number }>;

/** Whether the newest trade the page knows is in the answer with all there is to say of it. An edge can hold the page from before it. */
const settled = ({ rows }: TradePage, head: string | null) => head === null || rows.some(row => row.position === head && (row.action !== null || row.withheld));

/** Whether the server answers for the coin's trades. An older one is asked again after a while. */
export function useKeepsTrades(launchId: string | null | undefined): boolean {
  const known = useSyncExternalStore(subscribePadTrades, () => !!launchId && padTradesKnown(launchId), () => true);
  return known && !!launchId;
}

/** Whether to ask at all. The trades of people followed are a list of their own, whatever became of everybody's. */
function useCanAsk(launchId: string | null | undefined, following: boolean): boolean {
  const kept = useKeepsTrades(launchId);
  return following ? !!launchId : kept;
}

/**
 * The trades a search finds, newest first, page by page. Nothing is read again until the coin trades: `head`, the newest
 * trade on the page, whoever made it, says when.
 */
export function useTradePages(launchId: string | null | undefined, { sources, asked }: TradeSearch, { enabled, head, limit }: Readonly<{ enabled: boolean; head: string | null; limit: number }>) {
  const client = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  const following = sources.some(source => source.following), known = useCanAsk(launchId, following), reader = useFollowingReader(following);
  const keyOf = (search: Pick<TradeSearch, "sources" | "asked">, viewer: string | null = null) => [...queryKeys.home.all, "pad-trades", launchId, search.sources, search.asked, limit, viewer];
  const queryKey = keyOf({ sources, asked }, reader.key);
  const read = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Held> => {
      if (!reader.known) throw new Error("Could not load");
      const page = await readTradePage({ launchId: launchId!, signal, getAccessToken }, { sources, asked }, null, limit);
      const held = client.getQueryData<Held>(queryKey);
      const reads = settled(page, head) ? READS : held?.head === head ? held.reads + 1 : 1;
      return { ...withNewest(held, page), head, reads, pages: held?.pages ?? 1 };
    },
    enabled: enabled && known && !reader.waits && sources.length > 0, staleTime: READ_MS, gcTime: 30_000, retry: false, structuralSharing: false,
    // The trades at hand stand in at once: the last search's, or the coin's latest. One viewer's own never do for another
    // list, nor public ones for the people followed: only the server knows from when each lets their trades be theirs.
    placeholderData: (previous, query) => (query?.queryKey.at(-1) === queryKey.at(-1) ? previous : undefined) ?? (following ? undefined : client.getQueryData<Held>(keyOf(EVERY_TRADE))),
    refetchInterval: ({ state: { data, error, dataUpdatedAt, errorUpdatedAt } }) => {
      if (error) return error instanceof TradesNotKept || error instanceof TooManyFollowed ? false : spreadMs(FAILED_MS, errorUpdatedAt);
      return data && (data.head !== head || data.reads < READS) ? spreadMs(READ_MS, dataUpdatedAt) : false;
    },
  }, client);
  const next = read.data?.next ?? null, scope = JSON.stringify(queryKey);
  const older = useMutation({
    mutationFn: async ({ before }: { before: string; scope: string }) => {
      const turn = readerTurn(), page = await readTradePage({ launchId: launchId!, signal: AbortSignal.timeout(15_000), getAccessToken }, { sources, asked }, before, limit);
      // What the last reader asked for does not come back once the server refused them, or they changed.
      return readerTurn() === turn ? page : null;
    },
    // Another search can have the same newest trades, and so the same place to go on from.
    onSuccess: (page, { before, scope: of }) => client.setQueryData<Held>(queryKey, held =>
      page && of === scope && held?.next === before ? { ...held, rows: joinTrades(held.rows, page.rows), next: page.next, pages: held.pages + 1 } : held),
  }, client);
  const mine = older.variables?.scope === scope;
  return {
    rows: sources.length ? read.data?.rows : NO_ROWS, /** Pages read, empty ones too. */ pages: read.data?.pages ?? 0, /** They are another search's, until this one answers. */ standIn: read.isPlaceholderData, next: read.isPlaceholderData ? null : next, pending: sources.length > 0 && read.isPending, error: read.error, retry: () => void read.refetch(),
    older: { pending: mine && older.isPending, failed: mine && older.isError, load: next && !read.isPlaceholderData ? () => older.mutate({ before: next, scope }) : undefined },
  };
}

const NO_ROWS: readonly PadTradeRow[] = [];
export const TRADES_PAGE = 100;
/** How many pages back the facts go for a reader who scrolls on. */
const FACTS_PAGES = 30;

/** `wallet` is null where the list names a person instead. */
type ListedTrade = Readonly<{ digest: string | null; side: "buy" | "sell"; wallet: string | null; atoms: string | null }>;

/** Whether a row is the listed trade. Its place does not say: another list can put the same trade one event apart, where this one has the next. */
const isTrade = ({ side, coin_amount: atoms, trader }: PadTradeRow, listed: ListedTrade) =>
  side === listed.side && atoms === listed.atoms && (listed.wallet === null || trader?.toLowerCase() === listed.wallet.toLowerCase());

/**
 * What the listed trades were to the wallets that made them. `oldest`: the last trade in view, as far back as anybody
 * looks. The read is the same for everyone on the coin.
 */
export function useTradeFacts(launchId: string | null | undefined, enabled: boolean, head: string | null, oldest: string | null, decimals: number | null) {
  const { rows, next, older, pages } = useTradePages(launchId, EVERY_TRADE, { enabled: enabled && head !== null, head, limit: TRADES_PAGE });
  const last = rows?.at(-1)?.position;
  const behind = pages < FACTS_PAGES && !!next && !!last && !!oldest && compareEventCursors(oldest, last) < 0 && !older.pending && !older.failed;
  const { load } = older;
  // The list moved past what is known: the load is an answer to that, once per page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (behind) load?.(); }, [behind, next]);
  return useMemo(() => {
    const byDigest = Map.groupBy(rows ?? [], row => row.digest);
    return (listed: ListedTrade): TradeFacts | null => {
      const [row, twin] = (listed.digest && byDigest.get(listed.digest) || NO_ROWS).filter(row => isTrade(row, listed));
      // A transaction with two such trades cannot say which is meant.
      return row && !twin ? factsOf(row, decimals) : null;
    };
  }, [rows, decimals]);
}
