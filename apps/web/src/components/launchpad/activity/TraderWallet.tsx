"use client";

import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import styles from "./Activity.module.css";

/** A trader's wallet: press the short address to copy the full one, or open it on the viewer's explorer. */
export function TraderWallet({ address }: Readonly<{ address: string }>) {
  const explorer = useWalletExplorer(address);
  return <span className={styles.traderWallet}>
    <CopyAddress value={address} label="Wallet" copyLabel="Copy wallet address" />
    {explorer && <TransactionLink href={explorer.url} label={explorer.label} />}
  </span>;
}
