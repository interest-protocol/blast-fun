"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { marketRetryAfterAt } from "../coin-home/market-refresh";
import type { trendingReadOptions } from "./home-seeds";

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** An empty key must wait on Retry-After too. TanStack ignores staleness when it has no data. */
export function useTrendingRead(options: ReturnType<typeof trendingReadOptions>) {
  const client = useAppQueryClient();
  const { queryKey } = options;
  const cached = client.getQueryCache().find({ queryKey, exact: true });
  const retryAt = marketRetryAfterAt(cached);
  const waiting = options.enabled && retryAt > Date.now();
  const [wake, setWake] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const remaining = Math.min(MAX_TIMEOUT_MS, Math.max(1, retryAt - Date.now()));
    const timer = window.setTimeout(() => setWake((count) => count + 1), remaining);
    return () => window.clearTimeout(timer);
  }, [retryAt, waiting, wake]);

  // A different key's rows cannot stand in for the missing page while it waits or recovers.
  const throttledEmpty = retryAt > 0 && cached?.state.data === undefined;
  const read = useQuery({
    ...options,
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
  return { read, failed, waiting, retry };
}
