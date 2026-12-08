"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useState, type HTMLAttributes, type ReactNode, type RefCallback } from "react";

import { avatarSource } from "../../../avatar-source.ts";
import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { bondingPercent, ringColor, tileFace } from "../../../kit/Tile.tsx";
import { HolderCount } from "../HolderCount.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import { CoinLinks } from "./CoinLinks.tsx";
import { useRankMotion } from "../../../use-rank-motion.ts";
import { missingChange, missingMarketCap, popView, quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import styles from "./DesktopCoinCard.module.css";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "./DesktopQuickTrade.module.css";
import { CoinActivity } from "../CoinActivity.tsx";

export type DesktopCoinCardProps = Readonly<{
  quickSell?: QuickSellControl;
  coin: DesktopCoin;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own card). */
  quickBuy: QuickBuySetting | null;
  /** This card's buy is on its way. */
  busy?: boolean;
  onQuickBuy: QuickBuyPress;
  /** Bumped when the card has just landed on the board, which plays the arrival once. */
  arrival?: number;
  pop?: TradePop | null;
  inactive?: boolean;
  watch?: Readonly<{ key: string; ref: RefCallback<HTMLLIElement> }>;
}>;

/** The four creator tints the board gives the byline's ball (`gc-av`), picked by the creator's name. */
export type CreatorTone = "violet" | "cyan" | "gold" | "pink";
const CREATOR_TONES: readonly CreatorTone[] = ["violet", "cyan", "gold", "pink"];

export function creatorTone(name: string): CreatorTone {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CREATOR_TONES[(Math.imul(hash, 2654435761) >>> 0) % CREATOR_TONES.length]!;
}

/** The stretched coin link sits beneath its separate social, copy and buy controls. */
export function DesktopCoinCard({ coin, quickBuy, quickSell, busy = false, onQuickBuy, arrival, pop, inactive = false, watch }: DesktopCoinCardProps) {
  // Alternating classes, as the rows do: the same class on a second arrival would not replay.
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  const bubble = pop ? popView(pop) : null;
  return (
    <li className={clsx("gc", arrived)} data-list-row={coin.key} data-stat={watch?.key} inert={inactive} ref={watch?.ref}>
      <Link aria-label={cardLabel(coin)} className="gc-a" href={coin.href} />
      {pop && bubble ? <span aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span> : null}
      <span className="gc-b">
        <CardImage busy={busy} coin={coin} quickBuy={quickBuy} quickSell={quickSell} onQuickBuy={onQuickBuy} />
        <span className="gc-n">
          <span aria-hidden="true"><span>{coin.name}</span></span>
          {coin.verified ? <VerifiedMark size="s" /> : null}
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
          {coin.age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{coin.age}</span> : null}
        </span>
        <span className={clsx("gc-m", styles.byline)} data-socials={Object.values(coin.links).some(Boolean)}>
          <span aria-hidden="true"><span>{coin.symbol}</span></span>
          <span className={styles.socials}>
            <CoinLinks className={clsx("gc-so", styles.social)} coin={coin} />
          </span>
          {coin.creator ? (
            <span aria-hidden="true">
              <span>·</span>
              <CreatorBall creator={coin.creator} />
              <span><span>{coin.creator.name}</span></span>
            </span>
          ) : null}
        </span>
        <CardMarket coin={coin} />
        {coin.progress === null ? null : <BondingTrack progress={coin.progress} />}
      </span>
    </li>
  );
}

function CardMarket({ coin }: Readonly<{ coin: DesktopCoin }>) {
  const noTrades = coin.changeMissing === "no-trades";
  const period = coin.changePeriod ?? "24 hours";
  const movePeriod = period === "24 hours" ? "24h" : period.replace(" minutes", "m").replace(/ hours?$/, "h");
  const noMove = noTrades ? { text: "0%", note: `No trades in the last ${period}` } : missingChange(coin);
  return (
    <>
      <span className={clsx("gc-mc", "num", styles.stats)}>
        <span className={styles.metric}>
          <span aria-hidden="true">Market cap</span>
          {coin.marketCap
            ? <strong aria-hidden="true">{coin.marketCap}</strong>
            : <NoFigure explain {...missingMarketCap(coin)} />}
        </span>
        <span className={styles.holders}><HolderCount change={coin.holderChange} count={coin.holders} hidden /></span>
        <span className={styles.metric}>
          <span aria-hidden="true">{movePeriod}</span>
          {coin.change
            ? <Delta dir={coin.change.dir} hidden text={coin.change.text} />
            : <NoFigure explain {...noMove} />}
        </span>
      </span>
      <CoinActivity activity={coin.activity} />
      <span aria-hidden="true" className={styles.chart}>
        {hasSpark(coin.spark) ? (
          <>
            <Sparkline form="card-body" values={coin.spark} />
            <span className={styles.chartPeriod}>{coin.sparkPeriod ?? "24h"}</span>
          </>
        ) : null}
      </span>
    </>
  );
}

/** The grid of cards (`gc-grid`): as many columns as fit at the card's own width (kit.css). */
export function DesktopCoinGrid({ label, children, ranking }: Readonly<{
  label: string; children: ReactNode;
  ranking?: Readonly<{ group: string; order: string; paused: boolean; controls: HTMLAttributes<HTMLUListElement> }>;
}>) {
  const list = useRankMotion<HTMLUListElement>(ranking?.group ?? "grid", { order: ranking?.order, paused: ranking?.paused });
  return <ul aria-label={label} className={clsx("gc-grid", styles.grid)} ref={ranking ? list : undefined} role="list" {...ranking?.controls}>{children}</ul>;
}

/** The card's spoken name, in the board's order. */
export function cardLabel(coin: DesktopCoin): string {
  const parts = [coin.name, coin.symbol];
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.holders != null) parts.push(holdersLabel(coin.holders));
  if (coin.change) parts.push(`${coin.change.text} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.creator) parts.push(`by ${coin.creator.name}`);
  if (coin.hot) parts.push("hot");
  if (coin.activity) {
    parts.push(coin.activity.volume.label);
    if (coin.activity.dexSwaps) parts.push(coin.activity.dexSwaps.label);
  }
  return parts.join(", ");
}

function BondingTrack({ progress }: Readonly<{ progress: number }>) {
  const ring = ringColor(progress);
  const percent = bondingPercent(progress);
  return (
    <span aria-hidden="true" className={clsx(styles.bonding, ring.className)} data-ring={ring["data-ring"]}>
      <progress className={styles.track} max={100} value={percent} />
      <span>{percent}%</span>
    </span>
  );
}

function CardImage({ coin, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, undefined, images.failed);
  const face = tileFace(coin.key);
  return (
    <span className={clsx("gc-img", styles.art, face.className, quickSell && tradeStyles.cardImage)} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the square reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} data-coin-img="" decoding="async" key={url} referrerPolicy="no-referrer" src={url}
          onError={() => images.fail(url)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, url, images.fail)} />
      ) : (
        <span>{[...coin.symbol][0] ?? ""}</span>
      )}
      {coin.hot ? <HotTag form="card" /> : null}
      {quickBuy ? (
        // The kit's dock (`k-qbo`) places a row's buy; a card's rides the picture's foot (`gc-qb`).
        <span className={clsx("gc-qb", tradeStyles.pair, quickSell && tradeStyles.card)} data-long-preset={(quickBuy.amount?.length ?? 0) > 8 || undefined}>
          <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
            disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs}
            onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
          {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
        </span>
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
