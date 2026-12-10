"use client";

import { useMemo } from "react";

import { useSocialAccount } from "../use-social-account";

/**
 * The viewer's own wallet addresses, lower-cased for comparison. Empty while
 * signed out or before the account loads, so a surface that skips the viewer's
 * own trades shows every trade until it knows which are the viewer's.
 */
export function useOwnWallets(): ReadonlySet<string> {
  const { account } = useSocialAccount();
  const wallets = account?.wallets;
  return useMemo(() => new Set((wallets ?? []).map((wallet) => wallet.address.toLowerCase())), [wallets]);
}
