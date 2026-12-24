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
