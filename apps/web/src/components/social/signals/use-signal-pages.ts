"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SocialNotificationUnreadNewest } from "@blast/core/web/contracts/notifications.ts";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useUnreadNotifications } from "../notifications/use-unread-notifications.tsx";
import type { ApiResult } from "../social-api.ts";
import type { AccessTokenSource } from "../viewer-state-client.ts";
import { fetchLatestSignals, fetchSignals } from "./signals-client.ts";
import { hasNew, seenPage, signalItems, uniqueItems, type SignalItem } from "./signals-model.ts";

const noToken = async () => null;
/** Weeks one press looks back through for a row of the opened group. */
const WEEKS_A_PRESS = 4;
/** Ours: a read that hangs ends here, so the page can offer a retry. */
const READ_MS = 20_000;

/** Marks a page as seen once all of it is on screen: one write for each, whether or not it lands. A failed one puts the bell back. */
export function useSeenPage(page: SocialSignals | null, shown: boolean): void {
  const { count, markSeen } = useUnreadNotifications();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!page || !shown) return;
    const through = page.read_through;
    const see = () => {
      if (document.visibilityState !== "visible" || through === null || through === seen.current || (count === 0 && !hasNew(page))) return;
      seen.current = through;
      void markSeen(through);
    };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [count, page, shown, markSeen]);
}

/** The account's signals: this week's page, read on every visit, and the older ones it asks for. */
export function useSignalPages(accountId: string | null, getAccessToken: AccessTokenSource = noToken) {
  const client = useAppQueryClient();
  const toast = useToast();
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

  const [older, setOlder] = useState<readonly SocialSignals[]>([]);
  const [reading, setReading] = useState<"idle" | "busy" | "failed">("idle");
  const owner = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    owner.current = controller;
    return () => controller.abort();
  }, []);
  const last = older.at(-1) ?? page;
  const cursor = last?.next_cursor ?? null;
  /** Older weeks, until one has a row the reader asked for. False says a read failed. */
  const more = useCallback(async (wanted: (item: SignalItem) => boolean) => {
    const signal = owner.current?.signal;
    if (!cursor || !signal || signal.aborted) return false;
    setReading("busy");
    const pages: SocialSignals[] = [];
    let next: string | null = cursor;
    let failed = false;
    while (next && pages.length < WEEKS_A_PRESS && !pages.some(each => signalItems(each).some(wanted))) {
      const result: ApiResult<SocialSignals> = await fetchSignals({ getAccessToken, signal }, next);
      if (signal.aborted) return false;
      if (result.status !== "ok") {
        failed = true;
        toast(diagnosticMessage("Older signals couldn’t load. Try again.", result));
        break;
      }
      pages.push(result.body);
      next = result.body.next_cursor;
    }
    setReading(failed ? "failed" : "idle");
    setOlder(known => [...known, ...pages]);
    return !failed;
  }, [cursor, getAccessToken, toast]);

  const items = useMemo(() => page ? signalItems(page) : [], [page]);
  const olderItems = useMemo(() => uniqueItems(older.flatMap((each, index) => signalItems(each, index + 1))), [older]);
  return {
    status: page ? "ready" as const : query.isError ? "error" as const : "loading" as const,
    message: publicErrorMessage(query.error, "Your signals could not load. Try again."),
    /** The page as this visit read it, for {@link useSeenPage}. */
    fresh: data && fresh ? data : null,
    items, olderItems, hasMore: cursor !== null, reading, more, retry: () => void refetch(),
  };
}
