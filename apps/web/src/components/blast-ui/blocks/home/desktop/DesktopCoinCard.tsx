"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { avatarSource } from "../../../avatar-source.ts";
import { coinLogoUrl, useCoinImages } from "../../../coin-images.ts";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { tileFace } from "../../../kit/Tile.tsx";
import { quickBuyLabel, type DesktopCoin, type QuickBuySetting } from "./coin.ts";
import styles from "./DesktopCoinCard.module.css";

export type DesktopCoinCardProps = Readonly<{
  coin: DesktopCoin;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own card). */
  quickBuy: QuickBuySetting | null;
  /** This card's buy is on its way. */
  busy?: boolean;
  onQuickBuy: (coin: DesktopCoin) => void;
}>;

/** The four creator tints the board gives the byline's ball (`gc-av`), picked by the creator's name. */
export type CreatorTone = "violet" | "cyan" | "gold" | "pink";
const CREATOR_TONES: readonly CreatorTone[] = ["violet", "cyan", "gold", "pink"];

export function creatorTone(name: string): CreatorTone {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CREATOR_TONES[(Math.imul(hash, 2654435761) >>> 0) % CREATOR_TONES.length]!;
}

/**
 * A desktop Home grid card (`gc`): one link to the coin with its picture and day line, name,
 * ticker, X, creator and market cap; the quick buy floats in on hover or keyboard focus (kit.css).
 */
export function DesktopCoinCard({ coin, quickBuy, busy = false, onQuickBuy }: DesktopCoinCardProps) {
  return (
    <div className="gc" role="listitem">
      <Link aria-label={cardLabel(coin)} className="gc-a" href={coin.href}>
        <CardImage coin={coin} />
        <span aria-hidden="true" className="gc-n">
          <span><span>{coin.name}</span></span>
          {coin.verified ? <VerifiedMark size="s" /> : null}
        </span>
        <span aria-hidden="true" className="gc-m">
          <span><span>{coin.symbol}</span></span>
          {coin.links.x ? (
            <>
              <span>·</span>
              <svg fill="currentColor" viewBox="0 0 24 24">
                <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
              </svg>
            </>
          ) : null}
          {coin.creator ? (
            <>
              <span>·</span>
              <CreatorBall creator={coin.creator} />
              <span><span>{coin.creator.name}</span></span>
            </>
          ) : null}
        </span>
        {coin.marketCap ? (
          <span aria-hidden="true" className="gc-mc num">
            <b><span>{coin.marketCap}</span></b> MC{coin.age ? <> · <span>{coin.age}</span></> : null}
          </span>
        ) : null}
      </Link>
      {quickBuy ? (
        // The kit's quick-buy dock has no grid-card place (`gc-qb`); this is that wrapper, kit button inside.
        <div className="gc-qb">
          <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
            disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)}
            onClick={() => {
              if (quickBuy.amount && quickBuy.enough && !busy) onQuickBuy(coin);
            }} />
        </div>
      ) : null}
    </div>
  );
}

/** The grid of cards (`gc-grid`): six across on a wide screen, four, then two (kit.css). */
export function DesktopCoinGrid({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div aria-label={label} className="gc-grid" role="list">{children}</div>;
}

/** The card's spoken name, in the board's order. */
export function cardLabel(coin: DesktopCoin): string {
  const parts = [coin.name, coin.symbol];
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.creator) parts.push(`by ${coin.creator.name}`);
  return parts.join(", ");
}

/**
 * The square picture (`gc-img`): the coin's logo filling it, or its letter on the coin's generated
 * art (`tileFace`), with the day's line across the foot. The kit tile is a fixed-size `k-tile`, so
 * this square is the card's own.
 */
function CardImage({ coin }: Readonly<{ coin: DesktopCoin }>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, undefined, images.failed);
  const face = tileFace(coin.key);
  return (
    <span aria-hidden="true" className={`gc-img ${face.className}`} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the square reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} decoding="async" key={url} referrerPolicy="no-referrer" src={url} onError={() => images.fail(url)} />
      ) : (
        <span>{[...coin.symbol][0] ?? ""}</span>
      )}
      {coin.spark && coin.spark.length > 1 ? <Sparkline form="card" values={coin.spark} /> : null}
    </span>
  );
}

/** The creator's ball in the byline: their picture, or their initial on a creator tint. */
function CreatorBall({ creator }: Readonly<{ creator: NonNullable<DesktopCoin["creator"]> }>) {
  const url = avatarSource(creator.avatar);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={`gc-av ${styles.av}`} data-tone={creatorTone(creator.name)}>
      {url && failed !== url ? (
        // A remote picture of any host; a failure falls back to the initial.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} decoding="async" key={url} referrerPolicy="no-referrer" src={url} onError={() => setFailed(url)} />
      ) : (
        <span>{[...creator.name][0] ?? ""}</span>
      )}
    </span>
  );
}
