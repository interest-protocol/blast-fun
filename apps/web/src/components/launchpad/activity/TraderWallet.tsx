"use client";

import { shortAddress } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import styles from "./Activity.module.css";

/** A trader's wallet: open its Blast page, copy the full address, or open it on the viewer's explorer. `named`: the trader has a profile. */
export function TraderWallet({ address, named = false }: Readonly<{ address: string; named?: boolean }>) {
  const explorer = useWalletExplorer(address);
  const page = named ? "Profile" : "Wallet";
  return <span className={styles.traderWallet}>
    <CopyAddress className={styles.traderAddress} value={address} copyLabel="Copy wallet address" />
    <KitButtonLink className={styles.traderPageLink} href={walletPagePath(address)} size="xs" variant="text" aria-label={`${page} ${shortAddress(address)}`}>{page}</KitButtonLink>
    {explorer && <TransactionLink href={explorer.url} label={explorer.label} />}
  </span>;
}
