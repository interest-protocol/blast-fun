"use client";

import type { ReactNode } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { useLaunchWallet } from "./wallet-trades";
import { tradeWalletLabels, WALLET_LABELS, type WalletLabel } from "./wallet-labels";
import { WalletLabelIcon } from "#web/components/blast-ui/blocks/coin/WalletLabelIcon.tsx";
import styles from "./Activity.module.css";

export function WalletAddress({ address, row, label, children, onInspect, copyName }: Readonly<{
  copyName?: string;
  address: string;
  row?: ActivityRow;
  label: string;
  children?: ReactNode;
  onInspect?: (open: boolean) => void;
}>) {
  const deployer = useLaunchWallet();
  const labels: readonly WalletLabel[] = row ? tradeWalletLabels(row, deployer) : address === deployer ? ["deployer"] : [];
  const tags = labels.map((key) => WALLET_LABELS[key]);
  const description = tags.map(({ name, detail }) => `${name}. ${detail}`).join(" ");
  const badges = tags.length > 0 && <span className={styles.walletIcons} aria-hidden="true">{labels.map(key => <WalletLabelIcon key={key} label={key} />)}</span>;
  if (copyName) return <span className={styles.tradeWallet} data-wallet-only={copyName === shortAddress(address) || undefined}>
    <CopyAddress inline value={address} name={copyName} copyLabel="Copy wallet address" className={styles.traderCopy} />
    {badges && <KitPopover>
      <KitPopoverTrigger className={styles.tradeBadges} openOnHover aria-label={description}>{badges}</KitPopoverTrigger>
      <KitPopoverNote label="Trade labels">{tags.map(tag => <div key={tag.name}><strong>{tag.name}</strong> · {tag.detail}</div>)}</KitPopoverNote>
    </KitPopover>}
  </span>;
  return <InspectValue value={address} label={label} description={description} onOpenChange={onInspect}>
    <span className={styles.walletLabel}>{children ?? shortAddress(address)}</span>
    {badges}
  </InspectValue>;
}
