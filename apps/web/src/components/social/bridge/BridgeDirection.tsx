import { IconButton } from "#web/components/blast-ui/Button.tsx";
import { SwapIcon } from "#web/components/blast-ui/Icons.tsx";

import styles from "./bridge.module.css";

export function BridgeDirection({ outgoing = false, disabled, onFlip }: Readonly<{
  outgoing?: boolean;
  disabled: boolean;
  onFlip?: () => void;
}>) {
  if (!onFlip) return null;
  return (
    <IconButton
      aria-label={outgoing ? "Switch to Ethereum to Sui" : "Switch to Sui to Ethereum"}
      className={styles.direction}
      disabled={disabled}
      onClick={onFlip}
      size="touch"
      variant="secondary"
    >
      <SwapIcon />
    </IconButton>
  );
}
