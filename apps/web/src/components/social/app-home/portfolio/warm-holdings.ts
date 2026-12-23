import type { QueryClient } from "@tanstack/react-query";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { portfolioQuery } from "../../queries";
import type { AccessTokenSource } from "../../viewer-state-client";

export function currentWalletSync(summary: SocialPortfolio | null, full: SocialPortfolio | undefined) {
  const expected = summary?.wallet_sync;
  const received = full?.wallet_sync;
  if (expected?.status !== "ready" || received?.status !== "ready") return false;
  return !expected.checkpoint || !received.checkpoint || BigInt(received.checkpoint) >= BigInt(expected.checkpoint);
}

/** Pair cold reads for one wallet in this viewer's account. Hold an early full response
 * until its exact summary finishes so React Query publishes them in order.
 * Later summary refreshes still invalidate the full read as usual. */
export function warmHoldings(client: QueryClient, token: AccessTokenSource, address: string) {
  const summary = portfolioQuery(token, undefined, true, address);
  const pending = client.getQueryCache().find({ queryKey: summary.queryKey, exact: true });
  if (pending?.state.fetchStatus !== "fetching" || pending.state.data || !pending.promise) return;
  const full = portfolioQuery(token, undefined, false, address);
  const current = client.getQueryState(full.queryKey);
  if (current && (current.status !== "pending" || current.fetchStatus !== "idle")) return;
  const read = full.queryFn;
  if (typeof read !== "function") return;
  const verified = pending.promise;
  return client.prefetchQuery({
    ...full,
    retry: false,
    queryFn: async context => {
      const [holdings] = await Promise.all([read(context), verified]);
      return holdings;
    },
  });
}

/** Waits before each read a pressed Sell makes: a buy the index has not caught up with usually lands within seconds. */
const NOW_WAITS_MS = [0, 1_500, 3_000];

/**
 * The wallet's holdings from a finished read, for a sale pressed while the screen's own read is behind.
 * It fills the shared query, so every surface moves with it. Null when the read fails or stays behind.
 */
export async function readHoldingsNow(client: QueryClient, token: AccessTokenSource, address: string, waits: readonly number[] = NOW_WAITS_MS) {
  const full = portfolioQuery(token, undefined, false, address);
  const summaryKey = portfolioQuery(token, undefined, true, address).queryKey;
  for (const wait of waits) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    const holdings = await client.fetchQuery({ ...full, staleTime: 0, retry: false }).catch(() => null);
    const readAt = client.getQueryState(full.queryKey)?.dataUpdatedAt ?? 0;
    const seen = client.getQueryData(summaryKey)?.wallet_sync?.checkpoint;
    const sync = holdings?.wallet_sync;
    if (holdings?.coins && sync?.status === "ready" && (!seen || !sync.checkpoint || BigInt(sync.checkpoint) >= BigInt(seen))) return { coins: holdings.coins, readAt };
  }
  return null;
}
