"use client";

import { useCallback, useEffect, useState } from "react";

import type { LinkWallets } from "./LinkWalletSheet";

export const loadLinkWalletDappKit = () => import("./link-wallet-dapp-kit");

/**
 * Every Sui wallet the browser offers, read while the link sheet is open: null until the
 * first list, "unavailable" when the wallet code failed to load (`retry` loads it again).
 * The last list stays between sheet opens, so a reopened sheet shows it at once; a failure
 * does not, so a reopened sheet loads the wallets again instead of opening on the alert.
 */
export function useLinkWallets(active: boolean): Readonly<{ wallets: LinkWallets; retry(): void }> {
  const [wallets, setWallets] = useState<LinkWallets>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setWallets(null);
    setAttempt((previous) => previous + 1);
  }, []);
  useEffect(() => {
    if (!active) return;
    let unsubscribe: (() => void) | undefined;
    let live = true;
    void loadLinkWalletDappKit()
      .then(({ subscribeLinkWallets }) => {
        if (live) unsubscribe = subscribeLinkWallets(setWallets);
      })
      .catch(() => {
        if (live) setWallets("unavailable");
      });
    return () => {
      live = false;
      unsubscribe?.();
      setWallets((previous) => (Array.isArray(previous) ? previous : null));
    };
  }, [active, attempt]);
  return { wallets, retry };
}
