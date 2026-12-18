"use client";

import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import styles from "./Activity.module.css";

/** A trader's wallet: open its Blast page, copy the full address, or open it on the viewer's explorer. */
export function TraderWallet({ address }: Readonly<{ address: string }>) {
  const explorer = useWalletExplorer(address);
  return <span className={styles.traderWallet}>
    <CopyAddress value={address} label="Wallet" copyLabel="Copy wallet address" />
    <KitButtonLink href={walletPagePath(address)} size="xs" variant="text">Wallet page</KitButtonLink>
    {explorer && <TransactionLink href={explorer.url} label={explorer.label} />}
  </span>;
}
