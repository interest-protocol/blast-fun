import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";

/** Omitting wallet preserves the account read. Invalid selectors never widen it. */
export async function portfolioWallets(wallets: SocialAccountWalletLister, accountId: string, params: URLSearchParams) {
  const selected = params.get("wallet");
  if (selected !== null && (params.getAll("wallet").length !== 1 || !/^0x[0-9a-f]{64}$/.test(selected))) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "wallet" } });
  }
  const linked = await wallets.wallets(accountId);
  if (selected === null) return { selected, wallets: linked };
  const wallet = linked.find(({ address }) => address === selected);
  if (!wallet) throw new SocialRouteError("not_found");
  return { selected, wallets: [wallet] };
}
