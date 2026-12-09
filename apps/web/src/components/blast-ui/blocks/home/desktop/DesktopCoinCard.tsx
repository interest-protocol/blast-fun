"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import type { HTMLAttributes, ReactNode, RefCallback } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { FigurePlaceholder } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { bondingPercent, tileFace } from "../../../kit/Tile.tsx";
import { useBefore } from "../use-before.ts";
import { CardActivity, CardBonding, CardHeadline, CardSub } from "../CardFigures.tsx";
import { changeTrend, holderSell, shownVolume } from "../card-figures.ts";
import { CoinLinks } from "./CoinLinks.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import { useRankMotion } from "../../../use-rank-motion.ts";
import { missingChange, missingMarketCap, popView, quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import styles from "./DesktopCoinCard.module.css";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "./DesktopQuickTrade.module.css";
import { CreatorLaunches, CreatorLine, CreatorPlaceholder } from "../CoinCreatorLine.tsx";
import { CARD_STAT_KEYS, STAT_WORD, type CoinStat, type StatKey } from "../coin-stats.ts";
import { StatIcon } from "../StatIcon.tsx";

export type DesktopCoinCardProps = Readonly<{
  /** The trader's quick sell for this coin; shown only while they hold it. */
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

/**
 * A coin in the desktop grid, as a picture card: the 16:10 picture with its HOT pill, price line
 * and trade bubble, the bonding bar, the name with its copy control, `SYMBOL · holders · age`, who
 * launched it, the live market cap with its change, the activity line and the four trader stats.
 * The stretched coin link sits beneath the copy, buy and sell controls; buy and Sell ride the
 * picture's corner on hover or focus.
 */
export function DesktopCoinCard({ coin, quickBuy, quickSell, busy = false, onQuickBuy, arrival, pop, inactive = false, watch }: DesktopCoinCardProps) {
  // Alternating classes, as the rows do: the same class on a second arrival would not replay.
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  const before = useBefore(coin);
  return (
    <li className={clsx("gc", arrived)} data-list-row={coin.key} data-stat={watch?.key} inert={inactive} ref={watch?.ref}>
      <Link aria-label={cardLabel(coin)} className="gc-a" href={coin.href} />
      <span className={clsx("gc-b", styles.body)}>
        <CardImage busy={busy} coin={coin} pop={pop ?? null} quickBuy={quickBuy} quickSell={holderSell(quickSell)} onQuickBuy={onQuickBuy} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <span className="gc-n">
          <span aria-hidden="true"><span>{coin.name}</span></span>
          {coin.verified ? <VerifiedMark size="s" /> : null}
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
        </span>
        <CardSub age={coin.age} end={<CoinLinks className={clsx("gc-so", styles.social)} coin={coin} />}
          holderChange={coin.holderChange} holders={coin.holders} pinkHolders={coin.standout?.holders} symbol={coin.symbol} />
        <CardCreator coin={coin} />
        <CardHeadline before={before} change={coin.change} className={clsx("gc-mc", styles.headline)} explain marketCap={coin.marketCap}
          missing={missingMarketCap(coin)} missingChange={missingChange(coin)} period={coin.changePeriod} standout={coin.standout} tick={coin.tick ?? 0} />
        <CardActivity activity={coin.activity} className={styles.activity} counts={false} pinkVolume={coin.standout?.volume}
          onFirstBuy={quickBuy ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: (event) => onQuickBuy(coin, event.shiftKey) } : undefined} />
        <CardStats coin={coin} />
      </span>
    </li>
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

/** The card's spoken name: what the card draws, in its order. */
export function cardLabel(coin: DesktopCoin): string {
  const parts = [coin.name, coin.symbol];
  if (coin.holders != null && coin.holders > 0) parts.push(holdersLabel(coin.holders));
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.change) parts.push(`${coin.change.text} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  if (coin.creator) parts.push(coin.creator.say ?? `by ${coin.creator.name}`);
  if (coin.hot) parts.push("hot");
  const volume = shownVolume(coin.activity);
  if (volume) parts.push(volume.label);
  if (coin.activity?.trades) parts.push(coin.activity.trades.label);
  return parts.join(", ");
}

function CardImage({ coin, pop, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  pop: TradePop | null;
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, undefined, images.failed);
  const face = tileFace(coin.key);
  const bubble = pop ? popView(pop) : null;
  return (
    <span className={clsx("gc-img", styles.art, face.className, quickSell && tradeStyles.cardImage)} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the picture's ratio reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} data-coin-img="" decoding="async" key={url} referrerPolicy="no-referrer" src={url}
          onError={() => images.fail(url)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, url, images.fail)} />
      ) : (
        <span aria-hidden="true">{[...coin.symbol][0] ?? ""}</span>
      )}
      {hasSpark(coin.spark) ? <Sparkline form="card" trend={changeTrend(coin.change)} values={coin.spark} /> : null}
      {coin.hot ? <HotTag form="card" /> : null}
      {pop && bubble ? <span aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span> : null}
      <CardActions busy={busy} coin={coin} quickBuy={quickBuy} quickSell={quickSell} onQuickBuy={onQuickBuy} />
    </span>
  );
}

/** Buy and (for a holder) Sell on the picture's foot; kit.css shows them on hover, focus or touch. */
function CardActions({ coin, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  if (!quickBuy && !quickSell) return null;
  return (
    // The kit's dock (`k-qbo`) places a row's buy; a card's rides the picture's foot (`gc-qb`).
    <span className={clsx("gc-qb", tradeStyles.pair, quickSell && tradeStyles.card, styles.actions)} data-long-preset={(quickBuy?.amount?.length ?? 0) > 8 || undefined}>
      {quickBuy ? (
        <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
          disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs}
          onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      ) : null}
      {quickSell ? <PortfolioSell card compact name={coin.name} {...quickSell} /> : null}
    </span>
  );
}

/**
 * Who launched it, under the byline: the creator line (the copy control for a wallet) and their
 * earlier launches. Both rows always hold their place, empty when there is nothing to say and a
 * placeholder while the read is on the way, so the card never changes size.
 */
function CardCreator({ coin }: Readonly<{ coin: DesktopCoin }>) {
  if (coin.statsPending) return <span className={styles.creator}><CreatorPlaceholder /><span className={styles.launches} /></span>;
  return (
    <span className={styles.creator}>
      {coin.creator ? <CreatorLine creator={coin.creator} followers /> : <span className={styles.creatorRow} />}
      <span className={styles.launches}>{coin.creator ? <CreatorLaunches creator={coin.creator} /> : null}</span>
    </span>
  );
}

/** One stat cell: icon, word and figure; "Dev sold" in red. A held figure is muted (the block says "old" once). */
function StatCell({ name, stat }: Readonly<{ name: StatKey; stat: CoinStat }>) {
  return (
    <span className={styles.stat} data-old={stat.old || undefined} data-sold={stat.sold || undefined}>
      <StatIcon kind={name} />
      <span aria-hidden="true">
        {stat.sold ? stat.text : <>{STAT_WORD[name]} <b data-tone={stat.tone}><LiveRollText text={stat.text} /></b></>}
      </span>
      <span className="vh">{stat.say}</span>
    </span>
  );
}

/**
 * The card's four trader stats, two by two, each in its own fixed cell: TX, Net, Top 10 and Dev.
 * A stat with nothing to say leaves its cell empty (the others never move up into it), and while
 * the read is on the way each missing one holds a placeholder.
 */
function CardStats({ coin }: Readonly<{ coin: DesktopCoin }>) {
  // Held figures from a stalled feed: the block says "old" once, beside the cells.
  const old = CARD_STAT_KEYS.some((key) => coin.stats?.[key]?.old);
  return (
    <span className={clsx("num", styles.statGrid)} data-old={old || undefined}>
      {CARD_STAT_KEYS.map((key) => {
        // A stat the read already has shows at once (a ranked row carries its TX); only a missing one waits.
        const stat = coin.stats?.[key];
        // No figure for a known reason: the cell stays empty, the reason spoken and in a hover title.
        if (stat?.none) return <span className={styles.stat} key={key} title={stat.say}><span className="vh">{stat.say}</span></span>;
        if (stat) return <StatCell key={key} name={key} stat={stat} />;
        return coin.statsPending ? <span className={styles.stat} key={key}><StatIcon kind={key} /><FigurePlaceholder /></span>
          : <span aria-hidden="true" className={styles.stat} key={key} />;
      })}
      {old ? <span aria-hidden="true" className={styles.old}>old</span> : null}
    </span>
  );
}
