"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useState, type ReactNode } from "react";
import { BookIcon, DocIcon, ExternalIcon, GlobeIcon, LinkIcon, TelegramIcon, XLogo } from "../../Icons.tsx";
import { CopyButton } from "../../CopyButton.tsx";
import { IconButtonLink } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { PriceCurrencySelect } from "./PriceCurrencySelect.tsx";
import { CoinShare } from "./CoinShareCard.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { linkTip } from "./link-tip.ts";
import type { CoinShareModel } from "./coin-share-card.ts";
import type { CoinRiskModel } from "./coin-risk-card.ts";
import styles from "./bonding-coin.module.css";

function projectLinkIcon(label: string) {
  switch (label) {
    case "Website": return <GlobeIcon />;
    case "Docs": return <BookIcon />;
    case "Audit": return <DocIcon />;
    case "X": return <XLogo />;
    case "Telegram": return <TelegramIcon />;
    default: return <ExternalIcon />;
  }
}

/** Keep the same target when the account or presale follow state changes. */
export function CoinFollow({ following, callsign, onToggle, size }: Readonly<{
  following: boolean; callsign?: string; onToggle: () => void;
  /** `lg` beside a page head's 44px actions. */
  size?: "md" | "lg";
}>) {
  const action = following ? "Unfollow" : "Follow";
  return <KitButton className={toolbar.filter} data-feel-follow="" aria-label={callsign ? `${action} @${callsign}` : action} aria-pressed={following}
    title={action} onClick={onToggle} size={size}>
    {action}
  </KitButton>;
}

export function CoinProjectLinks({ links, share, risk, children }: Readonly<{
  links: readonly Readonly<{ label: string; url: string }>[];
  /** The coin's share card, opened from the row's first glyph. */
  share?: CoinShareModel | null;
  /** The coin's risk check, offered beside the share card when the page has its checks. */
  risk?: CoinRiskModel | null;
  children?: ReactNode;
}>) {
  if (!links.length && !children && !share) return null;
  return <span className={styles.coinActions}>
    {share && <CoinShare model={share} risk={risk} triggerClassName={styles.projectLink} />}
    {links.map(({ label, url }) => <HoverTip key={label} say={linkTip(label, url)}>
      <IconButtonLink className={styles.projectLink} aria-label={linkTip(label, url)} href={url} target="_blank" rel="noopener noreferrer" size="xs">
        {projectLinkIcon(label)}
      </IconButtonLink>
    </HoverTip>)}
    {/* The coin's short link (blast.fun/c/…), beside its socials so it is found where links are. */}
    {share && <CopyButton className={styles.projectLink} size="xs" icon={<LinkIcon />} label={linkTip("Copy link", share.url)} tip={linkTip("Copy link", share.url)}
      failureMessage="Copying is blocked here. Copy the link from the address bar instead."
      onCopy={() => navigator.clipboard.writeText(share.url).then(() => true)} />}
    {children}
  </span>;
}

export function CoinMetadataRow({ metadata, stats, showCurrency = false }: Readonly<{
  metadata: ReactNode; stats?: ReactNode; showCurrency?: boolean;
}>) {
  return <div className={styles.headerMetadata} data-coin-actions="">
    {metadata}
    {(stats || showCurrency) && <span className={styles.mobileDetails}><CoinHeaderDetails metadata={metadata} stats={stats} showCurrency={showCurrency} /></span>}
  </div>;
}

/** Secondary phone information stays available without taking height from the plot. */
function CoinHeaderDetails({ metadata, stats, showCurrency }: Readonly<{ metadata: ReactNode; stats?: ReactNode; showCurrency: boolean }>) {
  const [open, setOpen] = useState(false);
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<KitButton variant="text" size="lg" aria-label={showCurrency ? "Stats and price currency" : "Stats"}>Stats</KitButton>} />
    <KitSheetPopup>
      <KitSheetHeader title="Token details" />
      <div className={styles.headerDetails}>
        {showCurrency && <div className={styles.detailsCurrency}><span>Price currency</span><PriceCurrencySelect /></div>}
        <div className={styles.detailsStats}>{stats}</div>
        <div className={styles.detailsMetadata}>{metadata}</div>
      </div>
    </KitSheetPopup>
  </KitSheet>;
}
