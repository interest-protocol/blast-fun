"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { SignalList } from "@blast/core/web/contracts/signals.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { apiResultOfError, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { AccessTokenSource } from "../viewer-state-client.ts";
import { fetchSignals } from "./signals-client.ts";
import { signalItems, uniqueItems, type SignalGroup, type SignalItem, type SignalKind } from "./signals-model.ts";

/** Notifications are kept 90 days, so a press that looks for one person ends at the last of them. */
const WEEKS_KEPT = 13;

/** A press that brought no row: how far back it read, or null when that was all. */
export type Looked = Readonly<{ back: number | null }>;
const noToken = async () => null;

/** The server's name of each group. */
const LISTS: Readonly<Record<SignalGroup, SignalList>> = { you: "payout", buys: "buy", sells: "sell", bonding: "bonding", presales: "presale", moves: "move" };

/**
 * The older weeks of the group that is open, from `cursor` on. Opening it reads the first of them, which says whether
 * another one has a row: so what brings more is there only when it does. A visit reads each week once.
 */
export function useOlderSignals({ accountId, kind, cursor, fresh, getAccessToken = noToken }: Readonly<{
  accountId: string; kind: SignalKind; cursor: string | null; /** The page is this visit's own, so `cursor` stays. */ fresh: boolean; getAccessToken?: AccessTokenSource;
}>) {
  const client = useAppQueryClient();
  const toast = useToast();
  const { data, fetchNextPage, hasNextPage, isError, isFetching, refetch } = useInfiniteQuery({
    queryKey: queryKeys.me.notifications.olderSignals(accountId, kind),
    queryFn: async ({ pageParam, signal }) => unwrapApiResult(await fetchSignals({ getAccessToken, signal }, pageParam, kind === "all" ? null : LISTS[kind])),
    initialPageParam: cursor,
    getNextPageParam: last => last.next_cursor,
    enabled: fresh && kind !== "all" && cursor !== null,
    staleTime: Infinity,
  }, client);

  // The next visit reads on from a newer week.
  useEffect(() => () => client.removeQueries({ queryKey: queryKeys.me.notifications.olderSignals(accountId) }), [client, accountId]);
  const opened = useRef<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    opened.current = controller.signal;
    return () => controller.abort();
  }, [kind]);

  /** Older weeks until one adds a row the reader asked for: the next one, but for a person or a search. False says a read failed. */
  async function more(adds: (item: SignalItem) => boolean): Promise<boolean | Looked> {
    const signal = opened.current;
    let back: number | null = null;
    for (let week = 0; week < WEEKS_KEPT; week++) {
      const read = await (data || week ? fetchNextPage({ cancelRefetch: false }) : refetch());
      if (signal?.aborted) return false;
      if (read.isError) {
        toast(diagnosticMessage("Older signals couldn’t load. Try again.", apiResultOfError(read.error)), { id: "older-signals", tone: "error", life: 7000 });
        return false;
      }
      const pages = read.data?.pages ?? [];
      const last = pages.at(-1);
      if (last && signalItems(last, pages.length).some(adds)) return true;
      if (!last || last.next_cursor === null) return { back: null };
      back = last.from_ms;
    }
    return { back };
  }

  const items = useMemo(() => uniqueItems((data?.pages ?? []).flatMap((page, index) => signalItems(page, index + 1))), [data]);
  const reading = isFetching ? "busy" as const : isError ? "failed" as const : "idle" as const;
  return { items, more, reading, /** Whether another week has a row, or the last read failed. */ hasMore: hasNextPage || isError, /** The first of them is still to come. */ opening: kind !== "all" && cursor !== null && !data && !isError };
}
