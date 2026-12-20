import { walletIntervalSchema, walletLaunchesSchema } from "@blast/core/web/contracts/wallet-research.ts";
import { queryOptions } from "@tanstack/react-query";
import type { z } from "zod";
import { socialWalletPagePath, socialWalletPageSchema } from "@blast/core/web/contracts/wallet-page.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { PUBLIC_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

/** `GET /api/social/wallets/{address}`, anonymous: an answer for another address fails closed. */
export function fetchWalletPage(address: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, socialWalletPagePath(address) + "?research=page", { method: "GET" },
    socialWalletPageSchema.refine((page) => page.address === address));
}

/** The answer as the browser's read parses it, so a server read can seed the same query. */
export type WalletPageAnswer = z.infer<typeof socialWalletPageSchema>;

/** The wallet page's one read, refreshed each minute; a failed read waits for Try again. */
export function walletPageQuery(address: string) {
  return queryOptions({
    queryKey: queryKeys.wallets.read(address, "page"),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchWalletPage(address, signal)),
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: (query) => query.state.status === "error" ? false : 60_000,
    retry: false,
  });
}

export async function fetchWalletInterval(address: string, period: "1w" | "1m", signal: AbortSignal) {
  return unwrapApiResult(await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "?research=" + period, { method: "GET" },
    walletIntervalSchema.refine(value => value.address === address && value.period === period && value.pnl.period === period
      && (!value.daily_usd.length || (value.daily_usd.length === (period === "1w" ? 8 : 31)
        && value.daily_usd.at(-1) === value.pnl.totals.total_usd)))));
}

export async function fetchWalletLaunches(address: string, signal: AbortSignal) {
  return unwrapApiResult(await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "?research=launches", { method: "GET" },
    walletLaunchesSchema.refine(value => value.address === address)));
}
