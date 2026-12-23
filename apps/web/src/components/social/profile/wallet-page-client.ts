import { walletLaunchesSchema } from "@blast/core/web/contracts/wallet-research.ts";
import { intervalFor } from "./wallet-interval.ts";
import { queryOptions } from "@tanstack/react-query";
import type { z } from "@blast/core/lib/zod.ts";
import { PORTFOLIO_RECEIVED_PARAM } from "@blast/core/web/contracts/portfolio.ts";
import { socialWalletPagePath, socialWalletPageSchema } from "@blast/core/web/contracts/wallet-page.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { PUBLIC_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

/** `GET /api/social/wallets/{address}`, anonymous, each coin with its cost and the part somebody sent: an answer for another address fails closed. */
export function fetchWalletPage(address: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, socialWalletPagePath(address) + `?research=page&${PORTFOLIO_RECEIVED_PARAM}=1`, { method: "GET" },
    socialWalletPageSchema.refine((page) => page.address === address));
}

/** The answer as the browser's read parses it, so a server read can seed the same query. */
export type WalletPageAnswer = z.infer<typeof socialWalletPageSchema>;

/** The wallet page's one read, refreshed each minute; a failed read waits for Try again. */
export function walletPageQuery(address: string, seed?: { answer: Promise<WalletPageAnswer | null>; nowMs: number }) {
  return queryOptions({
    queryKey: queryKeys.wallets.read(address, "page"),
    queryFn: async ({ signal, client, queryKey }) => {
      // Only a cold mount can consume the streamed page. A refresh, retry or
      // return to a stale account must ask the server for current attribution.
      const state = client.getQueryState(queryKey);
      if (seed && !state?.dataUpdatedAt && !state?.errorUpdatedAt) {
        const page = await seed.answer;
        signal.throwIfAborted();
        const age = Date.now() - seed.nowMs;
        if (page?.address === address && age >= 0 && age < PUBLIC_STALE_MS) return page;
      }
      return unwrapApiResult(await fetchWalletPage(address, signal));
    },
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: (query) => query.state.status === "error" ? false : 60_000,
    retry: false,
  });
}

export async function fetchWalletInterval(address: string, period: "1w" | "1m", signal: AbortSignal) {
  return unwrapApiResult(await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "?research=" + period, { method: "GET" },
    intervalFor(address, period)));
}

export async function fetchWalletLaunches(address: string, signal: AbortSignal) {
  return unwrapApiResult(await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "?research=launches", { method: "GET" },
    walletLaunchesSchema.refine(value => value.address === address)));
}
