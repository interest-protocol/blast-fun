import type { MouseEventHandler, Ref } from "react";

import { FlipButton } from "#web/components/blast-ui/kit/IconButton.tsx";

import { MAYAN_BRIDGE_NETWORKS, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

export function BridgeDirection({ chain, outgoing = false, disabled, flipRef, onFlip }: Readonly<{
  chain: MayanBridgeNetwork;
  outgoing?: boolean;
  disabled: boolean;
  flipRef?: Ref<HTMLButtonElement>;
  onFlip?: MouseEventHandler<HTMLButtonElement>;
}>) {
  if (!onFlip) return null;
  const { label } = MAYAN_BRIDGE_NETWORKS[chain];
  return <FlipButton label={outgoing ? `Switch to ${label} to Sui` : `Switch to Sui to ${label}`} off={disabled} onFlip={onFlip} ref={flipRef} />;
}
