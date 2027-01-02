"use client";

import { PaidMark, usePaidCoin } from "../PaidMark.tsx";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";
import { shortPeriod } from "#web/lib/home-window.ts";

import { TradeRise } from "../TradeRise.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";

import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import type { HTMLAttributes, ReactNode, RefCallback } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { CautionMark, HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { coinInitial } from "../../../coin-artwork-identity.ts";
import { bondingPercent, tileFace } from "../../../kit/Tile.tsx";
import { useBefore } from "../use-before.ts";
import type { FirstBuyPress } from "../CoinActivity.tsx";
import { changeTrend } from "../card-figures.ts";
import { CardBonding, CardName } from "../CardFigures.tsx";
import { CreatorLaunches, CreatorLine } from "../CoinCreatorLine.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { PresaleTag } from "../PresaleTag.tsx";
import { RowLinks } from "./RowLinks.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import { useRankMotion, type RankAnchor } from "../../../use-rank-motion.ts";
import { leadFigure, moveFigure, moveWords, showsGain, missingChange, missingMarketCap, tradeDescription, quickBuyLabel, quickBuyTip, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { BuyModeFace, BuyModeWords } from "./BuyMode.tsx";
import { buyModeSlots } from "./buy-mode-slots.ts";
import type { BuyModeCoin } from "./buy-mode.ts";
import styles from "./DesktopCoinCard.module.css";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import { STAT_WORD, type CoinStat } from "../coin-stats.ts";
import { saleRaiseWords, type SaleRaise } from "../sale-raise.ts";

export type DesktopCoinCardProps = Readonly<{
  pinned?: boolean;
  /** The trader's quick sell for this coin; shown only while they hold it. */
  quickSell?: QuickSellControl;
  /** Buy mode is on: the whole card trades. */
  buyMode?: BuyModeCoin;
  coin: DesktopCoin;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own card). */
  quickBuy: QuickBuySetting | null;
  /** This card's buy is on its way. */
  busy?: boolean;
  onQuickBuy: QuickBuyPress;
  pop?: TradePop | null;
  inactive?: boolean;
  watch?: Readonly<{ lane?: string; key: string; ref?: RefCallback<HTMLLIElement> }>;
}>;

/** What a stat cell shows when its figure is unknown: every card keeps the same rows. */
const DASH = "—";

/**
 * A coin in the desktop grid, small enough for eight on a laptop: a wide crop of its picture with its price line, HOT and
 * the ⚡ quick buy, then the bonding bar while its curve fills, its ticker with copy, links and age, the live market cap
 * with its change pill, one line for who holds it and how much traded, the same line as on a row, and one for its largest
 * shares and who launched it. The coin page has the rest. The stretched coin link sits beneath the copy, link, buy and sell controls.
 */
export function DesktopCoinCard({ coin, quickBuy, quickSell, buyMode, pinned = false, busy = false, onQuickBuy, pop, inactive = false, watch }: DesktopCoinCardProps) {
  // In Buy mode the whole card trades, so its ⚡, Sell and First buy step out.
  const bolt = buyMode ? null : quickBuy;
  const sellAction = useCardSell(coin.name, quickSell, pinned);
  const before = useBefore(coin);
  const age = coin.presale?.clock ?? coin.age;
  const firstBuy: FirstBuyPress | undefined = bolt
    ? { label: `First buy: ${quickBuyLabel(bolt, coin.name)}`, onPress: (event) => onQuickBuy(coin, event.shiftKey), signs: bolt.signs, busy }
    : undefined;
  return (
    <li className={clsx("gc", styles.card)} data-list-row={coin.key} data-stat={watch?.key} data-list-lane={watch?.lane} inert={inactive} ref={watch?.ref}>
      <Link destinationCoin={coin} aria-description={tradeDescription(pop)} aria-label={cardLabel(coin)} className={kitSlots.gridLink} href={coin.href} />
      <span className={clsx("gc-b", styles.body)}>
        <CardImage busy={busy} coin={coin} quickBuy={bolt} quickSell={buyMode ? null : sellAction} onQuickBuy={onQuickBuy} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <span className={clsx(styles.info, buyModeSlots.lines)}>
          <span className={styles.title}>
            <b aria-hidden="true" className={clsx(styles.symbol, buyModeSlots.name)}><Ticker bare symbol={coin.symbol} /></b>
            {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} href={coin.href} size="s" tip /> : null}
            <RowLinks coin={coin} />
            {age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span> : null}
          </span>
          {coin.presale && !coin.marketCap ? <RaiseRow pop={pop} presale={coin.presale} /> : <CapRow before={before} coin={coin} pop={pop} />}
          <span className={styles.meta}>
            <CoinMeta board activity={coin.activity} backers={coin.presale?.backers} holderChange={coin.holderChange} holders={coin.holders} oneLine onFirstBuy={firstBuy} standout={coin.standout} />
          </span>
          <CardFoot coin={coin} />
          <BuyModeWords coin={buyMode} />
        </span>
      </span>
      <BuyModeFace coin={buyMode} />
    </li>
  );
}

/**
 * The two shares Trending's read carries (how much its ten largest holders and its dev hold), then who launched the coin and
 * their earlier launches. The line keeps its place without them, so no card below moves as they arrive.
 */
function CardFoot({ coin: { creator, stats } }: Readonly<{ coin: DesktopCoin }>) {
  const shares = [["top10", stats?.top10], ["dev", stats?.dev]] as const;
  const known = shares.filter((share): share is ["top10" | "dev", CoinStat] => Boolean(share[1] && !share[1].none));
  return <span className={clsx("num", styles.foot)}>
    {known.map(([key, stat]) => <span data-old={stat.old} data-sold={stat.sold} key={key} title={stat.say}>
      <span aria-hidden="true">{STAT_WORD[key]} <b><LiveRollText text={stat.sold ? "Sold" : stat.text} /></b></span>
      <span className="vh">{stat.say}</span>
    </span>)}
    {creator ? <span className={styles.by}><CreatorLine className={styles.creator} creator={creator} inline /><CreatorLaunches className={styles.launches} creator={creator} /></span> : null}
  </span>;
}

/** The grid of cards (`gc-grid`): as many 200 px-or-wider columns as fit, two on a phone. */
export function DesktopCoinGrid({ label, children, ranking }: Readonly<{
  label: string; children: ReactNode;
  ranking?: Readonly<{ group: string; order: string; anchor?: RankAnchor; controls: HTMLAttributes<HTMLUListElement> }>;
}>) {
  const list = useRankMotion<HTMLUListElement>(ranking?.group ?? "grid", { order: ranking?.order, anchor: ranking?.anchor });
  return <ul aria-label={label} className={clsx("gc-grid", styles.grid)} ref={ranking ? list : undefined} role="list" {...ranking?.controls}>{children}</ul>;
}

/** The card's spoken name: what the card draws, in its order. */
export function cardLabel(coin: DesktopCoin): string {
  const parts = [coin.name, coin.symbol];
  // Every counted figure the card draws is spoken here, a zero included, so each cell can stay silent.
  if (coin.holders != null) parts.push(holdersLabel(coin.holders));
  if (coin.presale) return [...parts, ...saleRaiseWords(coin.presale, coin.progress)].join(", ");
  if (coin.age) parts.push(`${coin.age} old`);
  const lead = leadFigure(coin);
  if (lead) parts.push(`${lead.word} ${lead.text}`);
  parts.push(...moveWords(coin));
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  if (coin.hot) parts.push("hot");
  if (coin.activity?.lastTrade) parts.push(coin.activity.lastTrade.label);
  else if (coin.activity?.volume.text) parts.push(coin.activity.volume.label);
  return parts.join(", ");
}

function CardImage({ coin, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  quickBuy: QuickBuySetting | null;
  quickSell: ReturnType<typeof useCardSell>;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  const paid = usePaidCoin(coin.key);
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, coin.address, images.failed);
  const face = tileFace(coin.address);
  // Enough samples draw the line. Its colour is the producer's (neutral when the line covers another
  // window than the change), else the change's, else the line's own direction.
  const spark = hasSpark(coin.spark) ? coin.spark : null;
  return (
    <span className={clsx("gc-img", styles.art, buyModeSlots.picture, face.className, quickSell && tradeStyles.cardImage)} data-face={face["data-face"]}>
      {url ? (
        // Public metadata can use any HTTPS host; the square picture reserves the size.
        <CoinMedia alt="" className={styles.logo} data-coin-img="" decoding="async" key={url} referrerPolicy="no-referrer" src={url}
          onError={() => images.fail(url)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, url, images.fail)} />
      ) : (
        <span aria-hidden="true">{coinInitial(coin.symbol)}</span>
      )}
      {spark ? <span aria-hidden="true" className="k-art-fade" /> : null}
      {spark ? <Sparkline series={coin.sparkSeries} form="card" trend={coin.sparkTrend ?? changeTrend(coin.change)} values={spark} /> : null}
      {coin.presale ? <span className={styles.presale}><PresaleTag allowlisted={coin.presale.allowlisted} /></span> : null}
      {coin.hot ? <HotTag form="card" href={coin.href} tip /> : null}
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      <CardName className={styles.name} coin={coin} />
      <CardActions busy={busy} coin={coin} quickBuy={quickBuy} quickSell={quickSell} onQuickBuy={onQuickBuy} />
    </span>
  );
}

/** The ⚡ quick buy and (for a holder) Sell, always showing on the picture's top right corner. */
function CardActions({ coin, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  quickBuy: QuickBuySetting | null;
  quickSell: ReturnType<typeof useCardSell>;
  busy: boolean;
  onQuickBuy: QuickBuyPress;
}>) {
  if (!quickBuy && !quickSell) return null;
  return (
    <span className={clsx("gc-qb", tradeStyles.pair, quickSell && tradeStyles.card, tradeStyles.actions)}>
      {quickBuy ? (
        <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes}
          disabled={!quickBuy.amount || (!quickBuy.enough && !quickBuy.routes)} form="desktop" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs} presale={Boolean(coin.presale)} onIntent={quickBuy.onIntent}
          tip={quickBuyTip(quickBuy, true)} onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      ) : null}
      {quickSell}
    </span>
  );
}

/**
 * The market cap at 20 px with the change beside it in a green or red pill. A missing reading is a
 * grey pill ("—", or "New" for a coin younger than the window) that opens its reason on a press.
 */
function CapRow({ coin, before, pop }: Readonly<{ coin: DesktopCoin; before: ReturnType<typeof useBefore>; pop?: TradePop | null }>) {
  const lead = leadFigure(coin);
  const move = moveFigure(coin);
  const missing = missingChange(coin);
  // A figure at the top of its Home list is bold (`laneStandouts`); a change only when it is up.
  const notableChange = Boolean(coin.standout?.change && move?.dir === "up");
  return (
    <span className={clsx("gc-mc num", styles.cap)}>
      {lead
        ? <b className={styles.capValue} data-standout={coin.standout?.marketCap || undefined}>
          <span aria-hidden="true"><RollText before={before.marketCap} text={lead.text} tick={before.tick} /></span>
          {coin.thinCap ? <CautionMark inline href={coin.href} say={coin.thinCap} /> : null}
        </b>
        : <NoFigure className={styles.capValue} explain text={DASH} {...missingMarketCap(coin)} />}
      {move ? (
        <span aria-hidden="true" className={styles.pill} data-dir={move.dir} data-standout={notableChange || undefined}>
          <Delta before={before.change} digits dir={move.dir} text={move.text} tick={before.tick} />
          {showsGain(coin) ? null : <span>{shortPeriod(coin.changePeriod)}</span>}
        </span>
      ) : showsGain(coin) ? null : <NoFigure className={styles.pill} explain note={missing.note} text={missing.text ?? DASH} />}
      <TradeRise over pop={pop} />
    </span>
  );
}

/** A presale has no market cap yet: what it raised at 20 px, its target in the pill beside it. */
function RaiseRow({ presale, pop }: Readonly<{ presale: SaleRaise; pop?: TradePop | null }>) {
  return (
    <span aria-hidden="true" className={clsx("gc-mc num", styles.cap)}>
      <b className={styles.capValue}><LiveRollText text={presale.raised} /></b>
      <span className={styles.pill}>of {presale.target}</span>
      <TradeRise over pop={pop} />
    </span>
  );
}
