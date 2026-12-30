"use client";

import { PaidMark, usePaidCoin } from "../PaidMark.tsx";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";
import { shortPeriod } from "#web/lib/home-window.ts";

import { TradeBubble, TradeFlash } from "../TradeFlash.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import type { HTMLAttributes, ReactNode, RefCallback } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { FigurePlaceholder, NoFigure } from "../../../kit/Figures.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { CautionMark, HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { coinInitial } from "../../../coin-artwork-identity.ts";
import { bondingPercent, tileFace } from "../../../kit/Tile.tsx";
import { useBefore } from "../use-before.ts";
import { FirstBuyCue, LastTrade, type CoinActivityView, type FirstBuyPress } from "../CoinActivity.tsx";
import { changeTrend, lastTradeLabel } from "../card-figures.ts";
import { CoinLinks } from "./CoinLinks.tsx";
import { HolderChange, HolderIcon } from "../HolderCount.tsx";
import { holdersLabel, holdersText } from "../holder-count-text.ts";
import { useRankMotion, type RankAnchor } from "../../../use-rank-motion.ts";
import { leadFigure, missingChange, missingMarketCap, tradeDescription, quickBuyLabel, quickBuyTip, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { BuyModeFace, BuyModeWords } from "./BuyMode.tsx";
import { buyModeSlots } from "./buy-mode-slots.ts";
import type { BuyModeCoin } from "./buy-mode.ts";
import styles from "./DesktopCoinCard.module.css";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import { CreatorLaunches, CreatorLine } from "../CoinCreatorLine.tsx";
import type { CoinStat } from "../coin-stats.ts";
import { presaleWord, saleRaiseWords, type SaleRaise } from "../sale-raise.ts";

/**
 * `trending` (the default): the 3 × 2 trader stats. `graduating`: the bonding curve's fill, then
 * holders, volume and the dev's share (Launches › Graduating).
 */
export type DesktopCoinCardVariant = "trending" | "graduating";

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
  /** Bumped when the card has just landed on the board, which plays the arrival once. */
  arrival?: number;
  pop?: TradePop | null;
  inactive?: boolean;
  watch?: Readonly<{ lane?: string; key: string; ref?: RefCallback<HTMLLIElement> }>;
  variant?: DesktopCoinCardVariant;
}>;

/** What a stat cell shows when its figure is unknown: every card keeps the same rows. */
const DASH = "—";

/**
 * A coin in the desktop grid: the square picture (the whole logo, its price line over a dark fade,
 * HOT top left and the ⚡ quick buy top right), the name with its age, `TICKER ⧉ links`, who launched
 * it, the live market cap with its change pill, then the variant's stats under a hairline. The
 * stretched coin link sits beneath the copy, link, buy and sell controls.
 */
export function DesktopCoinCard({ coin, quickBuy, quickSell, buyMode, pinned = false, busy = false, onQuickBuy, arrival, pop, inactive = false, watch, variant = "trending" }: DesktopCoinCardProps) {
  // Alternating classes, as the rows do: the same class on a second arrival would not replay.
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  // In Buy mode the whole card trades, so its ⚡, Sell and First buy step out.
  const bolt = buyMode ? null : quickBuy;
  const sellAction = useCardSell(coin.name, quickSell, pinned);
  const before = useBefore(coin);
  const age = coin.presale?.clock ?? coin.age;
  const firstBuy: FirstBuyPress | undefined = bolt
    ? { label: `First buy: ${quickBuyLabel(bolt, coin.name)}`, onPress: (event) => onQuickBuy(coin, event.shiftKey), signs: bolt.signs, busy }
    : undefined;
  return (
    <li className={clsx("gc", styles.card, arrived)} data-list-row={coin.key} data-stat={watch?.key} data-list-lane={watch?.lane} data-variant={variant} inert={inactive} ref={watch?.ref}>
      <TradeFlash pop={pop} />
      <Link destinationCoin={coin} aria-description={tradeDescription(pop)} aria-label={cardLabel(coin)} className={kitSlots.gridLink} href={coin.href} />
      <span className={clsx("gc-b", styles.body)}>
        <CardImage busy={busy} coin={coin} pop={pop ?? null} quickBuy={bolt} quickSell={buyMode ? null : sellAction} onQuickBuy={onQuickBuy} />
        <span className={styles.info}>
          <span className={clsx(styles.heading, buyModeSlots.lines)}>
            <span className={styles.title}>
              <span aria-hidden="true" className={clsx(styles.name, buyModeSlots.name)}>{coin.name}</span>
              {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} href={coin.href} size="s" tip /> : null}
              {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
              {age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span> : null}
            </span>
            <span className={styles.tickerLine}>
              <span aria-hidden="true" className={clsx("mono", styles.symbol)}><Ticker bare symbol={coin.symbol} /></span>
              <CopyControl aria-label={`Copy ${coin.name} address`} className={styles.copy} value={coin.address} />
              <CoinLinks className={clsx(kitSlots.gridSocial, styles.social)} coin={coin} />
            </span>
            <BuyModeWords coin={buyMode} />
          </span>
          <CardCreator coin={coin} />
          {coin.presale ? <RaiseRow presale={coin.presale} /> : <CapRow before={before} coin={coin} />}
          <CardStats coin={coin} variant={variant} onFirstBuy={firstBuy} />
        </span>
      </span>
      <BuyModeFace coin={buyMode} />
    </li>
  );
}

function CardStats({ coin, variant, onFirstBuy }: Readonly<{ coin: DesktopCoin; variant: DesktopCoinCardVariant; onFirstBuy: FirstBuyPress | undefined }>) {
  if (coin.presale) return <SaleStats coin={coin} presale={coin.presale} />;
  if (variant === "graduating") return <GraduatingFigures coin={coin} onFirstBuy={onFirstBuy} />;
  return <TrendingStats coin={coin} onFirstBuy={onFirstBuy} />;
}

/** The grid of cards (`gc-grid`): as many 240 px-or-wider columns as fit, two on a phone. */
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
  if (coin.change) parts.push(`${coin.change.text} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  if (coin.creator) parts.push(coin.creator.say ?? `by ${coin.creator.name}`);
  if (coin.hot) parts.push("hot");
  if (coin.activity?.lastTrade) parts.push(coin.activity.lastTrade.label);
  else if (coin.activity?.volume.text) parts.push(coin.activity.volume.label);
  if (coin.activity?.trades) parts.push(coin.activity.trades.label);
  return parts.join(", ");
}

function CardImage({ coin, pop, quickBuy, quickSell, busy, onQuickBuy }: Readonly<{
  coin: DesktopCoin;
  pop: TradePop | null;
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
      {coin.hot ? <HotTag form="card" href={coin.href} tip /> : null}
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      <TradeBubble pop={pop} />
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
 * Who launched it, when the read names someone: the creator line and their earlier launches. No
 * placeholder while the read loads: most Trending coins have no creator, and a placeholder that then
 * left would shrink the row. A card that gains the line takes it from its row's foot space.
 */
function CardCreator({ coin }: Readonly<{ coin: DesktopCoin }>) {
  if (!coin.creator) return null;
  return (
    <span className={styles.creator}>
      <CreatorLine creator={coin.creator} followers />
      <CreatorLaunches className={styles.launches} creator={coin.creator} />
    </span>
  );
}

/**
 * The market cap at 20 px with the change beside it in a green or red pill. A missing reading is a
 * grey pill ("—", or "New" for a coin younger than the window) that opens its reason on a press.
 */
function CapRow({ coin, before }: Readonly<{ coin: DesktopCoin; before: ReturnType<typeof useBefore> }>) {
  const lead = leadFigure(coin);
  const missing = missingChange(coin);
  // A figure at the top of its Home list is bold (`laneStandouts`); a change only when it is up.
  const notableChange = Boolean(coin.standout?.change && coin.change?.dir === "up");
  return (
    <span className={clsx("gc-mc num", styles.cap)}>
      {lead
        ? <b className={styles.capValue} data-standout={coin.standout?.marketCap || undefined}>
          <span aria-hidden="true"><RollText before={before.marketCap} text={lead.text} tick={before.tick} /></span>
          {coin.thinCap ? <CautionMark inline href={coin.href} say={coin.thinCap} /> : null}
        </b>
        : <NoFigure className={styles.capValue} explain text={DASH} {...missingMarketCap(coin)} />}
      {coin.change ? (
        <span aria-hidden="true" className={styles.pill} data-dir={coin.change.dir} data-standout={notableChange || undefined}>
          <Delta before={before.change} digits dir={coin.change.dir} text={coin.change.text} tick={before.tick} />
          <span>{shortPeriod(coin.changePeriod)}</span>
        </span>
      ) : <NoFigure className={styles.pill} explain note={missing.note} text={missing.text ?? DASH} />}
    </span>
  );
}

/** A presale has no market cap yet: what it raised at 20 px, its target in the pill beside it. */
function RaiseRow({ presale }: Readonly<{ presale: SaleRaise }>) {
  return (
    <span aria-hidden="true" className={clsx("gc-mc num", styles.cap)}>
      <b className={styles.capValue}><LiveRollText text={presale.raised} /></b>
      <span className={styles.pill}>of {presale.target}</span>
    </span>
  );
}

type Cell = Readonly<{ key: string; label: string; value: ReactNode; say?: string; tone?: "up" | "down" | "sold"; old?: boolean; notable?: boolean; empty?: boolean }>;

/**
 * One labelled figure: the word above, the value below. A missing one keeps its place without its word
 * and says why as the hover title and to a screen reader; a pending one shows a placeholder.
 */
function StatCells({ cells, old }: Readonly<{ cells: readonly Cell[]; old: boolean }>) {
  return (
    <span className={clsx("num", styles.stats)} data-old={old || undefined}>
      {cells.map((cell) => (
        <span className={styles.cell} data-old={cell.old || undefined} key={cell.key} title={cell.say}>
          <span aria-hidden="true" className={styles.label}>{cell.empty ? null : cell.label}</span>
          <span className={styles.value} data-standout={cell.notable || undefined} data-tone={cell.tone}>{cell.value}</span>
        </span>
      ))}
      {old ? <span aria-hidden="true" className={styles.old}>old</span> : null}
    </span>
  );
}

/**
 * A figure that may be missing: its text live, else a placeholder while the read is on the way, else
 * nothing: the reason stays spoken and in the cell's title. The drawn text is hidden; `say` is spoken
 * in its place. Leave `say` out for a fact the card's link label already speaks, so it is heard once.
 */
function figure(text: string | null | undefined, pending: boolean | undefined, say?: string): ReactNode {
  const spoken = say ? <span className="vh">{say}</span> : null;
  if (text) return <><span aria-hidden="true"><LiveRollText text={text} /></span>{spoken}</>;
  if (pending) return <FigurePlaceholder />;
  return spoken;
}

/**
 * Why a settled cell is empty when the read gave no reason of its own; nothing while it is still on
 * the way. The cell's label is hidden from screen readers, so `missing` names the figure.
 */
function emptyReason(say: string | undefined, waiting: boolean | undefined, missing: string): string | undefined {
  return say ?? (waiting ? undefined : missing);
}

/** A figure still on the way, or one the read never gave: its cell is `empty`. */
function missingFigure(reason: string | undefined, waiting: boolean | undefined, missing: string): Pick<Cell, "value" | "say" | "empty"> {
  const say = emptyReason(reason, waiting, missing);
  return { value: figure(null, waiting, say), say, empty: !waiting };
}

/** A trader stat from the read (`coin.stats`), with its reason when it has no figure. */
function statFigure(stat: CoinStat | undefined, pending: boolean | undefined, missing: string, soldWord = "Sold"): Pick<Cell, "value" | "say" | "tone" | "old" | "empty"> {
  if (!stat || stat.none) return missingFigure(stat?.say, pending && !stat, missing);
  if (stat.sold) return { value: figure(soldWord, false, stat.say), say: stat.say, tone: "sold" };
  return { value: figure(stat.text, false, stat.say), say: stat.say, tone: stat.tone, old: stat.old };
}

/**
 * The volume cell: the window's volume, or the `First buy` press for a coin nobody has traded. A
 * counted zero draws its `$0`, as the `Holders` and `Vol 5m` cells draw theirs — a labelled cell
 * that reads a zero and shows nothing looks unread. Only a text the read never produced
 * (`volume.text` null) leaves the cell empty with its reason. `shownVolume` stays the rule for the
 * inline lines, where a zero simply goes.
 */
function volumeCell(activity: CoinActivityView | undefined, pending: boolean | undefined, onFirstBuy: FirstBuyPress | undefined): Pick<Cell, "label" | "value" | "say" | "empty"> {
  const last = activity?.lastTrade;
  if (last) return { label: lastTradeLabel(last), value: <LastTrade labelled trade={last} />, say: last.label };
  return { label: `Vol ${activity?.volume.window ?? "24h"}`, ...volumeFigure(activity, pending, onFirstBuy) };
}

function volumeFigure(activity: CoinActivityView | undefined, pending: boolean | undefined, onFirstBuy: FirstBuyPress | undefined): Pick<Cell, "value" | "say" | "empty"> {
  if (activity?.firstBuy) return { value: <FirstBuyCue className={styles.firstBuy} press={onFirstBuy} /> };
  const counted = activity?.volume.text ?? null;
  // With no activity read the volume is unknown, not zero.
  const window = activity?.volume.window ?? "24h";
  // A counted figure is in the card's link label already; a missing one says why here.
  if (counted) return { value: figure(counted, false), say: activity?.volume.label };
  return missingFigure(activity?.volume.label, pending && !activity, activity ? `No ${window} volume yet` : `Vol ${window}: no reading yet`);
}

/**
 * A plain figure with its own label; an empty one says why, naming the figure (`missing`). `spoken` is
 * what is read aloud; undefined says nothing.
 */
function lineFigure(line: Readonly<{ text?: string; label?: string }> | undefined, waiting: boolean | undefined, spoken: string | undefined, missing: string): Pick<Cell, "value" | "say" | "empty"> {
  if (line?.text) return { value: figure(line.text, false, spoken), say: line.label };
  return missingFigure(line?.label, waiting, missing);
}

/**
 * The labelled `Holders` cell. A counted zero is a finished read with nobody holding, so it shows
 * its `0`, the same figure the coin page and the List column give; only an unknown count leaves the
 * cell empty with its reason. The card's link label speaks any counted figure (`cardLabel`), zero
 * included, so the cell itself stays silent and the count is heard once.
 *
 * The inline holder lines drop a zero instead (`CardSub`, `CoinMeta`): there the count is its own
 * label, so nothing to say means nothing to draw. The List's byline count is the exception — it
 * stands in for the hidden `Holders` column, so it draws a zero as that column would.
 */
function holdersFigure(coin: DesktopCoin): Pick<Cell, "value" | "say" | "empty"> {
  const counted = coin.holders ?? null;
  const waiting = Boolean(coin.statsPending) && counted === null;
  const say = counted === null ? emptyReason(undefined, waiting, "Holders: no reading yet") : undefined;
  return {
    say,
    empty: counted === null && !waiting,
    value: (
      <span className={styles.holders} data-holder-count={counted ?? undefined}>
        {counted !== null && coin.holderChange ? <HolderIcon /> : null}
        {figure(counted === null ? null : holdersText(counted), waiting, say)}
        {counted === null ? null : <HolderChange change={coin.holderChange} />}
      </span>
    ),
  };
}

/** Trending's 3 × 2: the window's volume, the last 5 minutes (unless that is the window), trades, holders, the top 10's share and the dev. */
function TrendingStats({ coin, onFirstBuy }: Readonly<{ coin: DesktopCoin; onFirstBuy: FirstBuyPress | undefined }>) {
  const { activity, stats, statsPending } = coin;
  const window = activity?.volume.window ?? "24h";
  // A stats count with no figure still carries its own reason (`say`), which the empty cell shows.
  const trades = activity?.trades ?? (stats?.tx ? { text: stats.tx.none ? undefined : stats.tx.text, label: stats.tx.say } : undefined);
  // The card's link label speaks `activity.trades`; only the stats' fallback count is spoken here.
  const tradesSaid = activity?.trades ? undefined : trades?.label;
  // A read with any trade count, zero included, fills `activity.trades`; with neither source the count
  // is unknown unless the coin has never traded (`firstBuy`), so only that case says "No trades yet".
  const noTrades = activity?.firstBuy ? `No ${window} trades yet` : `${window} trades: no reading yet`;
  const cells: Cell[] = [
    { key: "vol", ...volumeCell(activity, statsPending, onFirstBuy), notable: coin.standout?.volume },
    // A complete 5m count of nothing reads $0; stale or unpriced alike stay unknown.
    ...(window === "5m" ? [] : [{ key: "vol5", label: "Vol 5m", ...lineFigure(activity?.recentVolume, statsPending && !activity, activity?.recentVolume?.label, activity?.firstBuy ? "No 5m volume yet" : "Vol 5m: no reading yet") }]),
    { key: "txns", label: `Txns ${window}`, ...lineFigure(trades, statsPending && !trades, tradesSaid, noTrades) },
    { key: "holders", label: "Holders", ...holdersFigure(coin), notable: coin.standout?.holders },
    { key: "top10", label: "Top 10", ...statFigure(stats?.top10, statsPending, "Top 10 share: no reading yet") },
    { key: "dev", label: "Dev", ...statFigure(stats?.dev, statsPending, "Dev holdings: no reading yet") },
  ];
  const old = Boolean(stats?.top10?.old || stats?.dev?.old);
  return <StatCells cells={cells} old={old} />;
}

/** Graduating: the curve's fill in pink, then holders, volume and how much the dev still holds. */
function GraduatingFigures({ coin, onFirstBuy }: Readonly<{ coin: DesktopCoin; onFirstBuy: FirstBuyPress | undefined }>) {
  const { activity, stats, statsPending } = coin;
  const cells: Cell[] = [
    { key: "holders", label: "Holders", ...holdersFigure(coin), notable: coin.standout?.holders },
    { key: "vol", ...volumeCell(activity, statsPending, onFirstBuy), notable: coin.standout?.volume },
    { key: "dev", label: "Dev holds", ...statFigure(stats?.dev, statsPending, "Dev holdings: no reading yet") },
  ];
  return (
    <>
      {coin.progress === null ? null : <BondingCurve progress={coin.progress} />}
      <StatCells cells={cells} old={Boolean(stats?.dev?.old)} />
    </>
  );
}

/** A presale: its fill as the bar, then who backs it. Nothing trades yet, so it has no other figure. */
function SaleStats({ coin, presale }: Readonly<{ coin: DesktopCoin; presale: SaleRaise }>) {
  return (
    <>
      {coin.progress === null ? null : <BondingCurve progress={coin.progress} word={presaleWord(presale.allowlisted)} />}
      <StatCells cells={[{ key: "backers", label: "Backers", value: figure(holdersText(presale.backers), false) }]} old={false} />
    </>
  );
}

/** "Bonding curve 42%" over a 6 px pink bar, gold from 90% as the graduation ring is. */
function BondingCurve({ progress, word = "Bonding curve" }: Readonly<{ progress: number; word?: string }>) {
  const percent = bondingPercent(progress);
  return (
    <span aria-hidden="true" className={styles.bonding} data-gold={percent >= 90 || undefined}>
      <span className={styles.bondingWord}>{word}</span>
      <progress className={styles.track} max={100} value={percent} />
      <span className={clsx("num", styles.bondingPercent)}>{percent}%</span>
    </span>
  );
}
