"use client";

import type { ReactNode } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { useLaunchWallet } from "./wallet-trades";
import { tradeLabelDescriptions, tradeWalletLabels, type WalletLabel } from "./wallet-labels";
import { WalletConceptIcon } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import styles from "./Activity.module.css";

export function WalletAddress({ address, row, label, children }: Readonly<{
  address: string;
  row?: ActivityRow;
  label: string;
  children?: ReactNode;
}>) {
  const deployer = useLaunchWallet();
  const labels: readonly WalletLabel[] = row ? tradeWalletLabels(row, deployer) : address === deployer ? ["deployer"] : [];
  const tags = tradeLabelDescriptions(row, labels, useHidesOwn()(address));
  const description = tags.map(({ name, detail, facts }) => `${name}. ${facts.length ? facts.join(". ") : detail}`).join(" ");
  const badges = tags.length > 0 && <span className={styles.walletIcons} aria-hidden="true">{labels.map(key => <WalletConceptIcon key={key} concept={key} />)}</span>;
  const labelNote = badges && <KitPopover>
    <KitPopoverTrigger className={styles.tradeBadges} openOnHover aria-label={description}>{badges}</KitPopoverTrigger>
    <KitPopoverNote label="Trade labels">{tags.map(tag => tag.facts.length
      ? <div key={tag.name}><strong>{tag.name}</strong>{tag.facts.map(fact => <div key={fact}>{fact}</div>)}</div>
      : <div key={tag.name}><strong>{tag.name}</strong> · {tag.detail}</div>)}</KitPopoverNote>
  </KitPopover>;
  const copy = <CopyValue value={address} label={label}>
    <span className={styles.walletLabel}>{children ?? shortAddress(address)}</span>
  </CopyValue>;
  return labelNote ? <span className={styles.tradeWallet}>{copy}{labelNote}</span> : copy;
}
