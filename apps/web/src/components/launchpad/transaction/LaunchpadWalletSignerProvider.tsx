"use client";

import { lateLazy } from "#web/components/blast-ui/late-code.ts";
import { Suspense, useEffect, useMemo, type ReactNode } from "react";

import type { SignerKind } from "./action-machine";
import { PublicError } from "#web/lib/errors.ts";
import { LaunchpadSignerProvider } from "./LaunchpadSignerProvider";
import type { RegisterSignerBridge } from "./launchpad-signer-provider-model";

/** Answers the request that waits, and any after it, at once: a reload is what brings the wallet's code. */
function WalletFailed({ register }: Readonly<{ register: RegisterSignerBridge }>) {
  useEffect(() => {
    register({ current: () => null, connect: () => Promise.reject(new PublicError("The wallet connection could not load. Reload the page and try again.", { code: "wallet_code_unavailable" })) });
    return () => register(null);
  }, [register]);
  return null;
}

// Loaded on the first signer request, never for public readers.
const LaunchpadWalletBridge = lateLazy(() => import("./LaunchpadWalletBridge").then(module => module.default), WalletFailed);

/**
 * The production signer provider for launchpad actions: Privy embedded
 * wallets (when `privyAppId` is configured) and direct Sui wallets, mounted on
 * demand. Both sign for `network`; direct wallets use a launchpad-owned dApp
 * Kit for that network only.
 */
export function LaunchpadWalletSignerProvider({
  privyAppId,
  network,
  nonce,
  children,
}: Readonly<{ privyAppId: string | null; network: string; nonce: string; children: ReactNode }>) {
  const kinds = useMemo<readonly SignerKind[]>(() => (privyAppId ? ["privy", "wallet"] : ["wallet"]), [privyAppId]);
  return (
    <LaunchpadSignerProvider
      kinds={kinds}
      renderBridge={(register) => (
        <Suspense fallback={null}>
          <LaunchpadWalletBridge register={register} privyAppId={privyAppId} network={network} nonce={nonce} />
        </Suspense>
      )}
    >
      {children}
    </LaunchpadSignerProvider>
  );
}
