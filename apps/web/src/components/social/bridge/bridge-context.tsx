"use client";

import { createContext, useContext, type ReactNode } from "react";

import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";

const BridgeContext = createContext(false);
const BridgeOutContext = createContext(false);

/** Whether the server turned Bridge to Sui on. */
export function BridgeProvider({ enabled, reverseEnabled = false, children }: Readonly<{ enabled: boolean; reverseEnabled?: boolean; children: ReactNode }>) {
  return <BridgeContext value={enabled}><BridgeOutContext value={reverseEnabled}>{children}</BridgeOutContext></BridgeContext>;
}

export function useBridgeOutEnabled(): boolean {
  return useContext(BridgeOutContext);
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
