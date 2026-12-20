import { walletTradesSchema } from "@blast/core/web/contracts/wallet-trades.ts";
import { socialWalletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";

export async function fetchWalletTrades(address: string, before: string | null, signal: AbortSignal) {
  const page = before ? "?before=" + encodeURIComponent(before) : "";
  const result = await callSocialApi({ getAccessToken: async () => null, signal },
    socialWalletPagePath(address) + "/trades" + page, { method: "GET" },
    walletTradesSchema.refine((value) => value.address === address && (!value.next || value.next.startsWith(address + "."))));
  return unwrapApiResult(result);
}
