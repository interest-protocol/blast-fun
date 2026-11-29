import type { MouseEventHandler, Ref } from "react";

import { IconButton } from "#web/components/blast-ui/Button.tsx";
import { SwapIcon } from "#web/components/blast-ui/Icons.tsx";

import { MAYAN_BRIDGE_NETWORKS, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import styles from "./bridge.module.css";

export function BridgeDirection({ chain, outgoing = false, disabled, flipRef, onFlip }: Readonly<{
  chain: MayanBridgeNetwork;
  outgoing?: boolean;
  disabled: boolean;
  flipRef?: Ref<HTMLButtonElement>;
  onFlip?: MouseEventHandler<HTMLButtonElement>;
}>) {
  if (!onFlip) return null;
  const { label } = MAYAN_BRIDGE_NETWORKS[chain];
  return (
    <IconButton
      aria-label={outgoing ? `Switch to ${label} to Sui` : `Switch to Sui to ${label}`}
      className={styles.direction}
      disabled={disabled}
      onClick={onFlip}
      ref={flipRef}
      size="touch"
      variant="ink"
    >
      <SwapIcon />
    </IconButton>
  );
}
