"use client";

import clsx from "clsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useState, type ReactNode } from "react";
import { ButtonBase } from "../../ButtonBase.tsx";
import { AlertCircleIcon, BookIcon, DocIcon, ExternalIcon, GlobeIcon, LinkIcon, PlusIcon, ShareIcon, TelegramIcon, XLogo } from "../../Icons.tsx";
import { CopyButton, CopyGlyph } from "../../CopyButton.tsx";
import { IconButton, IconButtonLink } from "../../kit/IconButton.tsx";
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

/** Keep the same target when the follow state changes. */
export function CoinFollow({ following, callsign, onToggle }: Readonly<{
  following: boolean; callsign?: string; onToggle: () => void;
}>) {
  const action = following ? "Unfollow" : "Follow";
  return <KitButton className={toolbar.filter} data-follow-button="" aria-label={callsign ? `${action} @${callsign}` : action} aria-pressed={following}
    title={action} onClick={onToggle}>
    {action}
  </KitButton>;
}

/** The coin's follow control, a glyph beside Share or, with `row`, one of a coin row's own: a plus, then a check once followed. */
export function CoinFollowIcon({ symbol, following, retry = false, waiting = false, onToggle, row = false, className }: Readonly<{
  symbol: string; following: boolean; onToggle: () => void;
  /** The saved coins could not be read: a press reads them again. */
  retry?: boolean;
  /** The saved coins are being read, or this press is being saved: the glyph dims until it can answer. */
  waiting?: boolean;
  /** Beside a row's Copy, in its size. The row's own preview is up, so its words are a plain title. */
  row?: boolean;
  /** Layout only. */
  className?: string;
}>) {
  const action = `${following ? "Unfollow" : "Follow"} $${symbol.replace(/^\$/, "")}`;
  const label = retry ? "Couldn’t load followed coins. Retry" : action;
  const glyph = <CopyGlyph copied={following} icon={<PlusIcon />} />;
  // A list whose follows did not load dims every plus, where a warning on each row would shout.
  if (row) return <ButtonBase className={clsx(kitSlots.rowControl, styles.rowFollow, className)} aria-label={label} title={label}
    aria-disabled={waiting || undefined} data-following={following || undefined} data-unknown={waiting || retry || undefined} onClick={onToggle}>{glyph}</ButtonBase>;
  return <HoverTip say={label}>
    <IconButton className={styles.projectLink} size="xs" aria-label={label} aria-disabled={waiting || undefined} onClick={onToggle}>
      {retry ? <AlertCircleIcon /> : glyph}
    </IconButton>
  </HoverTip>;
}

export function CoinProjectLinks({ links, share, sharePending = false, risk, follow, children }: Readonly<{
  links: readonly Readonly<{ label: string; url: string }>[];
  /** The coin's share card, opened from the row's first glyph. */
  share?: CoinShareModel | null;
  /** The share card waits for a price: Share and Copy link hold their places, dimmed, so no icon moves when it lands. */
  sharePending?: boolean;
  /** The coin's risk check, offered beside the share card when the page has its checks. */
  risk?: CoinRiskModel | null;
  /** The coin's follow glyph, right after Share. */
  follow?: ReactNode;
  children?: ReactNode;
}>) {
  if (!links.length && !children && !share && !sharePending && !follow) return null;
  return <span className={styles.coinActions}>
    {share && <CoinShare model={share} risk={risk} triggerClassName={styles.projectLink} />}
    {!share && sharePending && <IconButton className={styles.projectLink} size="xs" aria-label="Share card" disabled><ShareIcon /></IconButton>}
    {follow}
    {links.map(({ label, url }) => <HoverTip key={label} say={linkTip(label, url)}>
      <IconButtonLink className={styles.projectLink} aria-label={linkTip(label, url)} href={url} target="_blank" rel="nofollow noopener noreferrer" size="xs">
        {projectLinkIcon(label)}
      </IconButtonLink>
    </HoverTip>)}
    {/* The coin's one link (`coinLink`), beside its socials so it is found where links are. */}
    {share && <CopyButton className={styles.projectLink} size="xs" icon={<LinkIcon />} label={linkTip("Copy link", share.url)} tip={linkTip("Copy link", share.url)}
      failureMessage="Copying is blocked here. Copy the link from the address bar instead."
      onCopy={() => navigator.clipboard.writeText(share.url).then(() => true)} />}
    {!share && sharePending && <IconButton className={styles.projectLink} size="xs" tone="muted" aria-label="Copy link" disabled><LinkIcon /></IconButton>}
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
