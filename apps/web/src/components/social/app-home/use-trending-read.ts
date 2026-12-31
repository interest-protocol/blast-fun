"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";

import { PublicError } from "#web/lib/errors.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
import { pollInterval, type AnsweredQuery } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { marketRetryAfterAt } from "../coin-home/market-refresh";
import type { trendingReadOptions } from "./home-seeds";

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** An empty key must wait on Retry-After too. TanStack ignores staleness when it has no data. */
export function useTrendingRead(options: ReturnType<typeof trendingReadOptions>, refreshMs?: number) {
  const client = useAppQueryClient();
  const { queryKey } = options;
  const cached = client.getQueryCache().find({ queryKey, exact: true });
  const retryAt = marketRetryAfterAt(cached);
  const subscribe = useCallback((notify: () => void) => {
    if (!options.enabled || retryAt === 0) return () => undefined;
    let timer: number | undefined;
    const checkDeadline = () => {
      const remaining = retryAt - Date.now();
      if (remaining <= 0) notify();
      else timer = window.setTimeout(checkDeadline, Math.min(MAX_TIMEOUT_MS, remaining));
    };
    checkDeadline();
    return () => window.clearTimeout(timer);
  }, [options.enabled, retryAt]);
  const waiting = useSyncExternalStore(subscribe, () => options.enabled && retryAt > Date.now(), () => false);

  // A different key's rows cannot stand in for the missing page while it waits or recovers.
  const throttledEmpty = retryAt > 0 && cached?.state.data === undefined;
  const read = useQuery({
    ...options,
    // Without its own refresh the app's default stands: a failed read asks again by itself.
    ...(refreshMs !== undefined && {
      // With no list to show yet, a failure asks again as soon as the app's default would.
      refetchInterval: waiting ? false as const : (query: AnsweredQuery & Parameters<typeof recheckFailed>[0]) => (query.state.dataUpdatedAt === 0 && recheckFailed(query)) || pollInterval(refreshMs, query),
      refetchOnWindowFocus: true,
    }),
    enabled: options.enabled && !(waiting && throttledEmpty),
    placeholderData: throttledEmpty ? undefined : options.placeholderData,
  }, client);
  // A retryable 429 can arrive while the result is still pending. Observe that failure too.
  const failure = read.failureReason;
  const serverAskedToWait = failure instanceof PublicError && failure.retryAfterSeconds !== null;
  const retry = async () => {
    const current = client.getQueryCache().find({ queryKey, exact: true });
    if (marketRetryAfterAt(current) > Date.now()) return;
    await read.refetch({ cancelRefetch: false });
  };
  const failed = (read.isError || serverAskedToWait || (options.enabled && throttledEmpty))
    && (read.data === undefined || read.isPlaceholderData);
  // A cached list can leave cooldown before its automatic retry settles. Keep its action mounted.
  const recovering = retryAt > 0 && read.fetchStatus !== "idle";
  return { read, failed, waiting, recovering, retry };
}
