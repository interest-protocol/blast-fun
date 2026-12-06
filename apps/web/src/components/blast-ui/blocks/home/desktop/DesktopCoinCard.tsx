"use client";

import clsx from "clsx";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { avatarSource } from "../../../avatar-source.ts";
import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { bondingPercent, ringColor, tileFace } from "../../../kit/Tile.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { missingChange, missingMarketCap, quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting } from "./coin.ts";
import styles from "./DesktopCoinCard.module.css";

export type DesktopCoinCardProps = Readonly<{
  coin: DesktopCoin;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own card). */
  quickBuy: QuickBuySetting | null;
  /** This card's buy is on its way. */
  busy?: boolean;
  onQuickBuy: QuickBuyPress;
  /** Bumped when the card has just landed on the board, which plays the arrival once. */
  arrival?: number;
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
 * A desktop Home grid card (`gc`): the coin's picture with how far along its curve it is and the
 * quick buy, then the name, ticker, X, creator, market cap, the day's move and its age.
 *
 * The card's own link is stretched and empty (`gc-a`), the rich row's pattern, and the body lies
 * over it letting presses fall through. A card that wrapped its whole body in one link could hold
 * no control of its own: the coin's X sat inside that link as a bare glyph, so pressing it opened
 * the coin instead of X, and there was nowhere to put the address.
 */
export function DesktopCoinCard({ coin, quickBuy, busy = false, onQuickBuy, arrival }: DesktopCoinCardProps) {
  // Alternating classes, as the rows do: the same class on a second arrival would not replay.
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  return (
    <li className={clsx("gc", arrived)}>
      <Link aria-label={cardLabel(coin)} className="gc-a" href={coin.href} />
      <span className="gc-b">
        <CardImage busy={busy} coin={coin} quickBuy={quickBuy} onQuickBuy={onQuickBuy} />
        <span className="gc-n">
          <span aria-hidden="true"><span>{coin.name}</span></span>
          {coin.verified ? <VerifiedMark size="s" /> : null}
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
        </span>
        <span className="gc-m">
          <span aria-hidden="true"><span>{coin.symbol}</span></span>
          {coin.links.x ? (
            <>
              <span aria-hidden="true">·</span>
              <a aria-label={`${coin.name} on X`} className="gc-so" href={coin.links.x} rel="noopener noreferrer" target="_blank">
                <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
                </svg>
              </a>
            </>
          ) : null}
          {coin.creator ? (
            <span aria-hidden="true">
              <span>·</span>
              <CreatorBall creator={coin.creator} />
              <span><span>{coin.creator.name}</span></span>
            </span>
          ) : null}
        </span>
        {/* The line always stands, so a card without a figure is the same height as one with it and
          * the grid never steps. A coin too new to have a market cap read says so rather than
          * dropping the line and leaving the card looking half-drawn. */}
        <span className="gc-mc num">
          {coin.marketCap
            ? <b aria-hidden="true"><span>{coin.marketCap}</span></b>
            : <NoFigure explain {...missingMarketCap(coin)} />}
          <span aria-hidden="true"> MC</span>
          {/* The day's move, which every row on the board shows and the card did not: a trader had to
            * open a coin to learn whether the market cap beside it had been climbing or falling all
            * day. Like the rows, a coin nobody traded shows no percentage and says why instead of a
            * figure that would be SUI's day printed as its own. */}
          <span aria-hidden="true"> · </span>
          {coin.change
            ? <Delta dir={coin.change.dir} hidden text={coin.change.text} />
            : <NoFigure explain {...missingChange(coin)} />}
          {coin.age ? <span aria-hidden="true"> · <span>{coin.age}</span></span> : null}
        </span>
      </span>
    </li>
  );
}

/** The grid of cards (`gc-grid`): as many columns as fit at the card's own width (kit.css). */
export function DesktopCoinGrid({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <ul aria-label={label} className={clsx("gc-grid", styles.grid)} role="list">{children}</ul>;
}

/** The card's spoken name, in the board's order. */
export function cardLabel(coin: DesktopCoin): string {
  const parts = [coin.name, coin.symbol];
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.change) parts.push(`${coin.change.text} in 24 hours`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.creator) parts.push(`by ${coin.creator.name}`);
  if (coin.hot) parts.push("hot");
  return parts.join(", ");
}

/**
 * The fill rounded DOWN to one of the 21 steps `DesktopCoinCard.module.css` carries a rule for.
 *
 * Down, not to the nearest: a bar that rounds up overstates, and the figure printed beside it
 * does not. Rounding to the nearest fifth drew a coin at 97.6% as a completely full bar next to
 * the words "97%" — the strongest claim the card can make, "this curve is finished", on a coin
 * with 2% still to raise. Flooring leaves the bar a little short of the figure instead, which is
 * the safe direction to be wrong in.
 *
 * A curve that really has filled is the exception and draws full, matching the 100 its figure
 * reads (`bondingPercent`). Quantising exists to stop a bar overstating a number still moving;
 * a complete curve has no such number, and showing it four steps short would understate the one
 * state a trader most needs to recognise.
 */
function fillStep(progress: number): string {
  if (progress >= 100) return "100";
  return String(Math.floor(Math.max(progress, 0) / 5) * 5);
}

/**
 * How far along its curve the coin is (`gc-bp`), on the picture's top corner. The row says this
 * with the ring around its 40px tile; a card's picture is far too big to ring, so the card states
 * the figure, over a short track that fills to the same point and takes the ring's own colour.
 *
 * A graduated coin gets none of it: the figure would read full every time and say nothing.
 */
function BondingPill({ progress }: Readonly<{ progress: number }>) {
  const ring = ringColor(progress);
  return (
    <span className={`gc-bp ${ring.className}`} data-ring={ring["data-ring"]}>
      <i className={styles.fill} data-p={fillStep(progress)} />
      {bondingPercent(progress)}%
    </span>
  );
}

/**
 * The square picture (`gc-img`): the coin's logo filling it, or its letter on the coin's generated
 * art (`tileFace`). The kit tile is a fixed-size `k-tile`, so this square is the card's own.
 *
 * No line across its foot any more: the day's shape is the percentage standing in the card's facts
 * line, and a 40px sparkline drawn over a coin's own artwork says less than the figure does while
 * taking a corner of the picture to say it.
 *
 * The curve sits in one corner and the buy in the other, both on the picture rather than over the
 * writing below it, which leaves every line of text its full width.
 */
function CardImage({ coin, quickBuy, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  quickBuy: QuickBuySetting | null;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, undefined, images.failed);
  const face = tileFace(coin.key);
  return (
    <span className={`gc-img ${face.className}`} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the square reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} decoding="async" key={url} referrerPolicy="no-referrer" src={url} onError={() => images.fail(url)} ref={(image) => settledImage(image, url, images.fail)} />
      ) : (
        <span>{[...coin.symbol][0] ?? ""}</span>
      )}
      {coin.progress === null ? null : <BondingPill progress={coin.progress} />}
      {coin.hot ? <HotTag form="card" /> : null}
      {quickBuy ? (
        // The kit's dock (`k-qbo`) places a row's buy; a card's rides the picture's foot (`gc-qb`).
        <div className="gc-qb">
          <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
            disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)}
            onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
        </div>
      ) : null}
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
        <img alt="" className={styles.logo} decoding="async" key={url} referrerPolicy="no-referrer" src={url} onError={() => setFailed(url)} ref={(image) => settledImage(image, url, setFailed)} />
      ) : (
        <span>{[...creator.name][0] ?? ""}</span>
      )}
    </span>
  );
}
