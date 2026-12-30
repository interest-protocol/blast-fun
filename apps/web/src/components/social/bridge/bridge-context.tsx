"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import { isMayanBridgeOutOrigin } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import { WalletTabs } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";

const BridgeContext = createContext(false);
const BridgeOutContext = createContext(false);

const WITHOUT_BRIDGE = ["deposit", "withdraw"] as const;
const WITH_BRIDGE = [...WITHOUT_BRIDGE, "bridge"] as const;

/** Whether the server turned Bridge to Sui on. Off, the wallet offers no way to it. */
export function BridgeProvider({ enabled, reverseEnabled = false, children }: Readonly<{ enabled: boolean; reverseEnabled?: boolean; children: ReactNode }>) {
  return <BridgeContext value={enabled}>
    <BridgeOutContext value={reverseEnabled}>
      <WalletTabs value={enabled ? WITH_BRIDGE : WITHOUT_BRIDGE}>{children}</WalletTabs>
    </BridgeOutContext>
  </BridgeContext>;
}

const subscribeOrigin = () => () => undefined;
const noReverse = () => false;
const bridgeOutOrigin = () => isMayanBridgeOutOrigin(window.location.origin);

/** Whether Bridge can turn around and send from Sui, so the card and its loading form agree on the arrow. */
export function useBridgeReverse(reverseEnabled?: boolean): boolean {
  const allowed = useSyncExternalStore(subscribeOrigin, bridgeOutOrigin, noReverse);
  const configured = useContext(BridgeOutContext);
  return (configured && allowed) || reverseEnabled === true;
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
