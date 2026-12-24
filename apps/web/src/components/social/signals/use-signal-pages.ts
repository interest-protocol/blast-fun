"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SocialNotificationUnreadNewest } from "@blast/core/web/contracts/notifications.ts";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useUnreadNotifications } from "../notifications/use-unread-notifications.tsx";
import type { AccessTokenSource } from "../viewer-state-client.ts";
import { fetchLatestSignals } from "./signals-client.ts";
import { seenPage, signalItems } from "./signals-model.ts";

const noToken = async () => null;
/** Ours: a read that hangs ends here, so the page can offer a retry. */
const READ_MS = 20_000;

/** The account's signals of this week, read on every visit. */
export function useSignalPages(accountId: string | null, getAccessToken: AccessTokenSource = noToken) {
  const client = useAppQueryClient();
  const { count } = useUnreadNotifications();
  const queryKey = useMemo(() => queryKeys.me.notifications.signals(accountId ?? ""), [accountId]);
  const query = useQuery({
    queryKey,
    // Like every read of `queries.ts` it goes on when its screen leaves: the page takes over the one its loading screen began.
    queryFn: async () => unwrapApiResult(await fetchLatestSignals({ getAccessToken, signal: AbortSignal.timeout(READ_MS) })),
    enabled: accountId !== null,
    refetchOnMount: "always",
    staleTime: Infinity,
  }, client);
  const { data, isFetchedAfterMount: fresh, refetch } = query;

  // The bell knows something arrived: only a fresh page has it, so the last visit's page is not shown first.
  const [waiting] = useState(count > 0);
  const page = data && (fresh || !waiting) ? data : null;

  // The next visit starts from what this one showed, with nothing new in it.
  useEffect(() => () => { client.setQueryData<SocialSignals>(queryKey, last => last && seenPage(last)); }, [client, queryKey]);

  // The bell heard of something newer than this page has. Once for each: one the page leaves out would ask forever.
  const { data: arrivals } = useQuery<SocialNotificationUnreadNewest>({ queryKey: queryKeys.me.notifications.arrivals(), queryFn: skipToken }, client);
  const newest = arrivals?.newest_unread_id ?? null;
  const through = fresh ? data?.read_through ?? "0" : null;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (newest === null || through === null || newest === asked.current || BigInt(newest) <= BigInt(through)) return;
    asked.current = newest;
    void client.invalidateQueries({ queryKey });
  }, [client, newest, queryKey, through]);

  const items = useMemo(() => page ? signalItems(page) : [], [page]);
  return {
    status: page ? "ready" as const : query.isError ? "error" as const : "loading" as const,
    message: publicErrorMessage(query.error, "Your signals could not load. Try again."),
    /** The page as this visit read it, for `useSeenPage`. */
    fresh: data && fresh ? data : null,
    items, /** Where older weeks begin; null when there are none. */ cursor: page?.next_cursor ?? null, retry: () => void refetch(),
  };
}
