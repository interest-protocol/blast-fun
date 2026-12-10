"use client";

import { useMemo } from "react";

import { useSocialAccount } from "../use-social-account";

/**
 * The viewer's own wallet addresses, as the account reports them. Empty while
 * signed out or before the account loads, so a surface that skips the viewer's
 * own trades shows every trade until it knows which are the viewer's.
 *
 * The addresses are canonical (`socialAddressSchema`), so callers compare them raw,
 * as the rest of the app does.
 */
export function useOwnWallets(): ReadonlySet<string> {
  const { account } = useSocialAccount();
  const wallets = account?.wallets;
  return useMemo(() => new Set((wallets ?? []).map((wallet) => wallet.address)), [wallets]);
}
