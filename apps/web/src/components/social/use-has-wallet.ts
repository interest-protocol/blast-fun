import { useContext } from "react";

import { SocialAccountContext } from "./use-social-account.ts";

/**
 * Whether the viewer's account has a wallet. While the account is read, the server's count of this browser's wallets
 * answers, so a page keeps the place of what only such a viewer gets from its first paint.
 */
export function useHasWallet(): boolean {
  const viewer = useContext(SocialAccountContext);
  return ((viewer?.status === "loading" ? viewer.walletCount : viewer?.account?.wallets.length) ?? 0) > 0;
}
