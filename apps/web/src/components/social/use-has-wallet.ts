import { useContext } from "react";

import { SocialAccountContext } from "../use-social-account.ts";

/**
 * Whether the orders line will come: an account with a wallet always gets it. While the account is read, the server's
 * count of this browser's wallets answers, so the page keeps the line's place from its first paint.
 */
export function useOrdersExpected(): boolean {
  const viewer = useContext(SocialAccountContext);
  return ((viewer?.status === "loading" ? viewer.walletCount : viewer?.account?.wallets.length) ?? 0) > 0;
}
