"use client";

import clsx from "clsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { use, type ReactNode } from "react";
import { ButtonBase } from "../../ButtonBase.tsx";
import { AlertCircleIcon, BookIcon, DocIcon, ExternalIcon, FloatingWindowIcon, GlobeIcon, LinkIcon, PlusIcon, SearchIcon, ShareIcon, TelegramIcon, XLogo } from "../../Icons.tsx";
import { CopyButton, CopyGlyph } from "../../CopyButton.tsx";
import { IconButton, IconButtonLink } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinShare } from "./CoinShareCard.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { CoinLink } from "./coin-link-context.ts";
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

/** The coin's follow control, first of the header's actions or, with `row`, one of a coin row's own: a plus, then a check once followed. */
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

/** The coin's own places, after its checks: the project's links, the coin on the viewer's explorer, and its short link. */
export function CoinProjectLinks({ links, coinType }: Readonly<{
  links: readonly Readonly<{ label: string; url: string }>[];
  /** Opens the coin on the explorer chosen in Settings. */
  coinType?: string | null;
}>) {
  const explorer = useExplorerUrl("coin", coinType);
  // The page's one link (`coinLink`), beside its socials so it is found where links are.
  const url = use(CoinLink);
  if (!links.length && !explorer && !url) return null;
  return <span className={styles.coinLinks}>
    {links.map(({ label, url: href }) => <HoverTip key={label} say={linkTip(label, href)}>
      <IconButtonLink className={styles.projectLink} aria-label={linkTip(label, href)} href={href} target="_blank" rel="nofollow noopener noreferrer" size="xs">
        {projectLinkIcon(label)}
      </IconButtonLink>
    </HoverTip>)}
    {explorer && <HoverTip say={linkTip("Explorer", explorer)}>
      <IconButtonLink className={styles.projectLink} aria-label={linkTip("Explorer", explorer)} href={explorer} target="_blank" rel="noopener noreferrer" size="xs"><SearchIcon /></IconButtonLink>
    </HoverTip>}
    {url && <CopyButton className={styles.projectLink} size="xs" icon={<LinkIcon />} label={linkTip("Copy link", url)} tip={linkTip("Copy link", url)}
      failureMessage="Copying is blocked here. Copy the link from the address bar instead."
      onCopy={() => navigator.clipboard.writeText(url).then(() => true)} />}
  </span>;
}

/** A phone's page in a window of its own, to keep the coin in view beside other work. */
const FLOATING = "popup,width=420,height=800";

/** What a viewer does with the coin, at the end of its first row: follow, share, float, and what the page adds (`children`). */
export function CoinActions({ share, sharePending = false, shareMenu, risk, follow, floating = false, children }: Readonly<{
  /** The coin's share card. */
  share?: CoinShareModel | null;
  /** The share card waits for a price: Share holds its place, dimmed. */
  sharePending?: boolean;
  /** Share for a coin whose card could never fill its market cap. */
  shareMenu?: ReactNode;
  /** The coin's risk check, offered beside the share card when the page has its checks. */
  risk?: CoinRiskModel | null;
  follow?: ReactNode;
  /** Offers the page in a small window; a phone, which has none, does not show it. */
  floating?: boolean;
  children?: ReactNode;
}>) {
  if (!children && !share && !sharePending && !shareMenu && !follow && !floating) return null;
  return <span className={styles.coinActions}>
    {follow}
    {shareMenu}
    {share && <CoinShare model={share} risk={risk} triggerClassName={styles.projectLink} />}
    {!share && sharePending && <IconButton className={styles.projectLink} size="xs" aria-label="Share card" disabled><ShareIcon /></IconButton>}
    {floating && <HoverTip say="Open in a small window">
      <IconButton className={styles.projectLink} data-floating="" size="xs" aria-label="Open in a small window"
        onClick={() => window.open(window.location.href, "_blank", FLOATING)}><FloatingWindowIcon /></IconButton>
    </HoverTip>}
    {children}
  </span>;
}

/** What a coin says about itself in the header's first row, by place. A narrow screen keeps `addresses`, `promote` and `more` in Coin details. */
export type CoinHeaderMeta = Readonly<{
  /** The coin and its dev, each copied in one press. */
  addresses: ReactNode;
  /** Age, venue and the checks, then the project's links. */
  chips: ReactNode;
  /** A phone's service warning: that page has no top bar to carry it. */
  status?: ReactNode;
  actions?: ReactNode;
  promote?: ReactNode;
  /** Only in Coin details: following the dev. */
  more?: ReactNode;
}>;

export function CoinHeaderRow({ meta, narrow }: Readonly<{ meta: CoinHeaderMeta; narrow: boolean }>) {
  return <>
    {!narrow && <div className={styles.headerMetadata} data-coin-addresses="">{meta.addresses}</div>}
    <div className={styles.headerChips} data-coin-chips="">{meta.chips}</div>
    {/* Each in its own place beside the icons, so they and their box stand still when it comes or goes. */}
    {meta.status && <div className={styles.headerStatus}>{meta.status}</div>}
    {!narrow && <div className={styles.headerPromote}>{meta.promote}</div>}
    {meta.actions && <div className={styles.headerActions} data-coin-actions="">{meta.actions}</div>}
  </>;
}

/** The part of the first row a narrow screen has no room for, behind Coin details. */
export function CoinDetailsRow({ meta }: Readonly<{ meta: CoinHeaderMeta }>) {
  return <div className={styles.headerMetadata} data-coin-addresses="">{meta.addresses}{meta.promote}{meta.more}</div>;
}
