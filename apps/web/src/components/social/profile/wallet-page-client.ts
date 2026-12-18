import { queryOptions } from "@tanstack/react-query";
import { socialWalletPagePath, socialWalletPageSchema } from "@blast/core/web/contracts/wallet-page.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { PUBLIC_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

/** `GET /api/social/wallets/{address}`, anonymous: an answer for another address fails closed. */
export function fetchWalletPage(address: string, signal?: AbortSignal) {
  return callSocialApi({ getAccessToken: async () => null, signal }, socialWalletPagePath(address), { method: "GET" },
    socialWalletPageSchema.refine((page) => page.address === address));
}

/** The wallet page's one read, refreshed each minute while it shows figures; a named or private answer stays as it is. */
export function walletPageQuery(address: string) {
  return queryOptions({
    queryKey: queryKeys.wallets.read(address, "page"),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchWalletPage(address, signal)),
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: (query) => query.state.data?.pnl && query.state.status !== "error" ? 60_000 : false,
    retry: false,
  });
}
