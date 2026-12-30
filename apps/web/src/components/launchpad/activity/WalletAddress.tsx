"use client";

import type { ReactNode } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { useLaunchWallet } from "./wallet-trades";
import { tradeLabelDescriptions, tradeWalletLabels, type WalletLabel } from "./wallet-labels";
import { WalletConceptIcon } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import styles from "./Activity.module.css";

/** `tagWords`: the row's avatar wears the tag's icon, so the tags read here as their names ("Whale"), never a second icon. */
export function WalletAddress({ address, row, label, children, copyName, tagWords = false }: Readonly<{
  copyName?: string;
  tagWords?: boolean;
  address: string;
  row?: ActivityRow;
  label: string;
  children?: ReactNode;
}>) {
  const deployer = useLaunchWallet();
  const labels: readonly WalletLabel[] = row ? tradeWalletLabels(row, deployer) : address === deployer ? ["deployer"] : [];
  const tags = tradeLabelDescriptions(row, labels);
  const description = tags.map(({ name, detail, facts }) => `${name}. ${facts.length ? facts.join(". ") : detail}`).join(" ");
  const badges = tags.length > 0 && <>
    {tagWords && <span className={styles.tagWords} aria-hidden="true">{tags[0].name}{tags.length > 1 && ` +${tags.length - 1}`}</span>}
    <span className={styles.walletIcons} aria-hidden="true">{labels.map(key => <WalletConceptIcon key={key} concept={key} />)}</span>
  </>;
  const labelNote = badges && <KitPopover>
    <KitPopoverTrigger className={styles.tradeBadges} openOnHover aria-label={description}>{badges}</KitPopoverTrigger>
    <KitPopoverNote label="Trade labels">{tags.map(tag => tag.facts.length
      ? <div key={tag.name}><strong>{tag.name}</strong>{tag.facts.map(fact => <div key={fact}>{fact}</div>)}</div>
      : <div key={tag.name}><strong>{tag.name}</strong> · {tag.detail}</div>)}</KitPopoverNote>
  </KitPopover>;
  if (copyName) return <span className={styles.tradeWallet} data-wallet-only={copyName === shortAddress(address) || undefined}>
    <CopyAddress inline value={address} name={copyName} copyLabel="Copy wallet address" className={styles.traderCopy} />
    {labelNote}
  </span>;
  const copy = <CopyValue value={address} label={label}>
    <span className={styles.walletLabel}>{children ?? shortAddress(address)}</span>
  </CopyValue>;
  return labelNote ? <span className={styles.tradeWallet}>{copy}{labelNote}</span> : copy;
}

/** The phone grid places the address and settlement qualifier together in its identity cell. */
export function HistoryWallet({ address, gross }: Readonly<{ address: string; gross: boolean }>) {
  return <span className={styles.tradeWallet} data-wallet-only="">
    <CopyAddress inline value={address} name={shortAddress(address)} copyLabel="Copy wallet address" className={styles.traderCopy} />
    {gross && <small title="Swap amounts before wallet fees">Gross</small>}
  </span>;
}
