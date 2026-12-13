"use client";

import { useEffect, useState } from "react";

export const loadWalletSigner = () => import("#web/components/sign-in/sui-wallet-signer.ts");

/** Watch installed apps and authorized accounts only while the choices are mounted. */
export function useExternalWalletApp(enabled: boolean) {
  const [resolve, setResolve] = useState<((address: string) => string | null) | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void loadWalletSigner().then(({ subscribeExternalWalletApps, externalWalletApp }) => {
      if (cancelled) return;
      unsubscribe = subscribeExternalWalletApps(() => {
        setResolve(() => (address: string) => externalWalletApp(address));
      });
    }).catch(() => undefined);
    return () => { cancelled = true; unsubscribe?.(); };
  }, [enabled]);
  return enabled ? resolve : undefined;
}
