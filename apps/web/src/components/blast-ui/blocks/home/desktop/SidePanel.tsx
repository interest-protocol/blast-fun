"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HideRightIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitButton, KitButtonLink } from "../../../kit/KitButton.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { TradeLine, type TradeLineModel } from "../TradeLine.tsx";
import { whileRead } from "../while-read.ts";
import styles from "./SidePanel.module.css";

/** A trader worth following. */
export type SideTrader = Readonly<{
  key: string;
  name: string;
  src?: string | null;
  href: string;
  /** What they made in the last seven days ("$1.2K", no sign). */
  profit: string;
  /** The follow button; it can come a moment later, and its room is kept. */
  follow: ReactNode;
}>;

export type SidePanelProps = Readonly<{
  /** Everyone's trades as they land. Left out where the page itself lists them. */
  trades?: Readonly<{
    /** Null while they load. */
    rows: readonly TradeLineModel[] | null;
    following: boolean;
    onFollowing: (following: boolean) => void;
    /** The read failed and there is nothing to show. */
    onRetry?: () => void;
    /** The list stays as it is while the reader is on it. */
    onHold: (held: boolean) => void;
  }>;
  /** Who did best this week, each with a Follow button. Left out while no server says so. */
  traders?: Readonly<{
    /** Null while they load. */
    rows: readonly SideTrader[] | null;
    /** The whole ranking. */
    allHref: string;
  }>;
  onHide: () => void;
}>;

function Head({ title, children, onHide }: Readonly<{ title: ReactNode; children?: ReactNode; onHide: () => void }>) {
  return <div className={styles.head}>
    <h3 className={styles.title}>{title}</h3>
    {children}
    <IconButton aria-label="Hide side panel" className={styles.hide} onClick={onHide} size="xs" tone="muted"><HideRightIcon size={16} /></IconButton>
  </div>;
}

function LiveTrades({ rows, following, onFollowing, onRetry, onHold, onHide }: NonNullable<SidePanelProps["trades"]> & Readonly<{ onHide: () => void }>) {
  return <section aria-label="Live trades" className={clsx(styles.card, styles.live)}>
    <Head onHide={onHide} title={<>Live<i aria-hidden="true" className={styles.dot} /></>}>
      <Seg aria-label="Trades by" items={[{ value: "all", label: "All" }, { value: "following", label: "Following" }]}
        onValueChange={(value) => onFollowing(value === "following")} size="sm" tight value={following ? "following" : "all"} />
    </Head>
    {rows === null && !onRetry ? <SkeletonRows count={6} label="Live trades" />
      : rows?.length ? <div className={styles.scroll} {...whileRead(onHold)}>
        <RankMotion as="ul" className={styles.trades} group={following ? "following" : "all"} order={rows.map(({ id }) => id).join()}>
          {rows.map((trade) => <li data-list-row={trade.id} key={trade.id}><TradeLine trade={trade} variant="side" /></li>)}
        </RankMotion>
      </div>
      : onRetry ? <EmptyState action={<KitButton onClick={onRetry} size="sm">Retry</KitButton>} compact role="alert" title="Trades did not load" />
      : <EmptyState compact title={following ? "No trades yet from who you follow" : "No trades yet"} />}
  </section>;
}

function TradersToFollow({ rows, allHref, onHide }: NonNullable<SidePanelProps["traders"]> & Readonly<{ onHide: () => void }>) {
  return <section aria-label="Traders to follow" className={clsx(styles.card, styles.traders)}>
    <Head onHide={onHide} title="Traders to follow"><span className={styles.total}>7d</span></Head>
    {rows === null ? <SkeletonRows count={5} label="Traders to follow" /> : <ul className={styles.list}>
      {rows.map(({ key, name, src, href, profit, follow }) => <li className={styles.trader} key={key}>
        <AvatarBall decorative name={name} size="sm" src={src} toneKey={key} />
        <IntentLink aria-label={`${name}, up ${profit} in 7 days`} className={styles.open} href={href}>
          <b className={styles.name} dir="auto">{name}</b>
          <span className={clsx("num", styles.profit)}>+{profit}</span>
        </IntentLink>
        <span className={styles.follow}>{follow}</span>
      </li>)}
    </ul>}
    <KitButtonLink className={styles.more} href={allHref} size="sm" variant="text">See the full ranking</KitButtonLink>
  </section>;
}

/** Home's right side on a wide screen: everyone's trades as they land, or the traders to follow. One press hides it and the lists take the room back. */
export function SidePanel({ trades, traders, onHide }: SidePanelProps) {
  if (!trades && !traders) return null;
  return <aside aria-label={trades ? "Live trades" : "Traders to follow"} className={styles.side}>
    {trades ? <LiveTrades {...trades} onHide={onHide} /> : traders && <TradersToFollow {...traders} onHide={onHide} />}
  </aside>;
}
