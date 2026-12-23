"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import { MAYAN_BRIDGE_OUT_DEV_ORIGIN } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";

const BridgeContext = createContext(false);
const BridgeOutContext = createContext(false);

/** Whether the server turned Bridge to Sui on. */
export function BridgeProvider({ enabled, reverseEnabled = false, children }: Readonly<{ enabled: boolean; reverseEnabled?: boolean; children: ReactNode }>) {
  return <BridgeContext value={enabled}><BridgeOutContext value={reverseEnabled}>{children}</BridgeOutContext></BridgeContext>;
}

const subscribeOrigin = () => () => undefined;
const noReverse = () => false;
const devOrigin = () => window.location.origin === MAYAN_BRIDGE_OUT_DEV_ORIGIN;

/** Whether Bridge can turn around and send from Sui, so the card and its loading form agree on the arrow. */
export function useBridgeReverse(reverseEnabled?: boolean): boolean {
  const dev = useSyncExternalStore(subscribeOrigin, devOrigin, noReverse);
  const configured = useContext(BridgeOutContext);
  return (configured && dev) || reverseEnabled === true;
}

/**
 * Whether the card can work: the flag is on and Privy is mounted (source
 * wallets connect through Privy). False hides every Bridge button.
 */
export function useBridge(): boolean {
  const enabled = useContext(BridgeContext);
  const privy = usePrivySessionMounted();
  return enabled && privy;
}
