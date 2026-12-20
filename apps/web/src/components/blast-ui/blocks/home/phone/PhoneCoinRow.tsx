"use client";

import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import paidStyles from "../PaidMark.module.css";

import { RowSignals } from "../RowSignals.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";

import { useConfirmedBuy } from "../use-confirmed-buy.ts";

import { TradeFlash } from "../TradeFlash.tsx";
import clsx from "clsx";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useId, useRef } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { HotTag, VERIFIED_MARK_LABEL, VerifiedMark } from "../../../kit/Tag.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { bondingPercent, TileRing, type TileRingForm } from "../../../kit/Tile.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import type { FirstBuyPress } from "../CoinActivity.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { readableUsdPrice } from "../../../../../lib/market-format.ts";
import { missingFigureWords, shownCount, tradeDescription, type TradePop } from "../desktop/coin.ts";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { phoneCoinLink, quickBuyLabel, spokenChange, spokenLinks, useBefore, type PhoneCoin, type PhoneLane, type PhoneQuickBuy } from "./coin.ts";
import { LinkGlyph } from "./phone-icons.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import styles from "./PhoneCoinRow.module.css";
import standout from "../Standout.module.css";
import { HolderCount } from "../HolderCount.tsx";
import { shownVolume } from "../card-figures.ts";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { launchStage, progressLead } from "../RowProgress.tsx";
import { PresaleLead, SaleRaiseFigures } from "../PresaleTag.tsx";
import { saleRaiseWords } from "../sale-raise.ts";

export type PhoneCoinRowProps = Readonly<{
  coin: PhoneCoin;
  /** The lane it sits in: New shows the age; Graduated draws the compact line row with its day line. */
  lane: PhoneLane;
  /** The screen's one quick-buy amount; null hides the bolt (the pay coin's own row). */
  quickBuy: PhoneQuickBuy | null;
  /** Tapping the bolt. When `quickBuy.enough` is false the screen explains the shortfall. */
  onQuickBuy: (coin: PhoneCoin) => void;
  /** This row's buy is on its way: the bolt spins and further taps are ignored. */
  busy?: boolean;
  /** The latest trade on this coin; a new `id` briefly replaces the secondary figures. */
  pop?: TradePop | null;
  /** Counts the user's own finished buys of this coin; each new count lights the bolt once. */
  bought?: number;
  /** The lane's arrival count when this coin just landed on top; its parity replays the slide-in. */
  arrival?: number;
  /** A row that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
  /** Only the Trending list and its Following filter show ranks and aligned activity. */
  trending?: Readonly<{ rank: number; blast: boolean }>;
  detailsPending?: boolean;
  pinned?: boolean;
  /** Sell beside the bolt, as on the grid card; the row shows it only while the trader holds the coin. */
  quickSell?: QuickSellControl;
}>;

function rowClass(lane: PhoneLane, enter?: number, arrival?: number) {
  return clsx("k-row m", styles.row, lane !== "graduated" && "lr-rich",
    enter !== undefined && ["k-new", styles.enter],
    arrival && (arrival % 2 ? "arr-a" : "arr-b"));
}

/** A phone Home row. The quick buy is a separate button. */
export function PhoneCoinRow({ coin, lane, quickBuy, onQuickBuy, busy = false, pop, bought = 0, arrival, enter, trending, detailsPending, quickSell, pinned = false }: PhoneCoinRowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  useConfirmedBuy(wrap, bought);
  const factsId = useId();
  const paid = usePaidCoin(coin.key);
  const link = { coin, paid, className: rowClass(lane, enter, arrival), enter, pop, rank: trending?.rank, factsId: trending ? factsId : undefined };
  // `First buy` uses the row's quick-buy action.
  const firstBuy: FirstBuyPress | undefined = coin.activity?.firstBuy && quickBuy
    ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: () => { if (!busy) onQuickBuy(coin); } }
    : undefined;

  const sell = useCardSell(coin.name, quickSell, pinned);
  const bolt = quickBuy ? (
    <QuickBuy amount={quickBuy.amount} busy={busy} coin={quickBuy.coin} disabled={!quickBuy.enough && !quickBuy.routes} form="phone" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs} presale={Boolean(coin.presale)} onIntent={quickBuy.onIntent}
      onClick={() => {
        if (!busy) onQuickBuy(coin);
      }} />
  ) : null;

  return (
    <div className={clsx("m-qbw", styles.wrap, paid && paidStyles.edge)} data-trending={trending ? "" : undefined} data-details-pending={detailsPending || undefined} data-sell={sell ? "" : undefined} ref={wrap}>
      {lane === "graduated" ? <LineLink {...link} held={Boolean(sell)} /> : <RichLink {...link} firstBuy={firstBuy} held={Boolean(sell)} showAge={lane === "new"} />}
      <div className={clsx(styles.actions, tradeStyles.phoneActions)} data-long-amount={(quickBuy?.amount.length ?? 0) > 10 || undefined}>
        {sell ? <span className={styles.sell}>{sell}</span> : null}
        {bolt}
      </div>
      {trending ? <TrendingFacts blast={trending.blast} coin={coin} id={factsId} /> : null}
    </div>
  );
}

/** A second hit area for the same coin, outside the action dock. The primary
 * link names these facts and is the row's single keyboard stop for navigation. */
function TrendingFacts({ coin, blast, id }: Readonly<{ coin: PhoneCoin; blast: boolean; id: string }>) {
  const volume = shownVolume(coin.activity);
  return (
    <Link {...phoneCoinLink(coin)} aria-label={coin.name} className={styles.factsLink} tabIndex={-1}>
      <span className={clsx("num", styles.trendingFacts)} id={id}>
        <span>{volume?.text ? <>
          <span aria-hidden="true">Vol {volume.window} <strong className={coin.standout?.volume ? standout.emphasis : undefined}><LiveRollText key={volume.window} text={volume.text} /></strong></span>
          <span className="vh">{volume.label}</span>
        </> : null}</span>
        <span>{coin.holders ? <HolderCount count={coin.holders} notable={coin.standout?.holders} /> : null}</span>
        <span>{launchStage(coin, blast)}</span>
        <span className={styles.trend}>{hasSpark(coin.spark) ? <>
          {coin.sparkPeriod ? <span><span className="vh">Trend </span>{coin.sparkPeriod}</span> : null}
          <Sparkline form="phone-row" trend={coin.sparkTrend} values={coin.spark} />
        </> : null}</span>
      </span>
    </Link>
  );
}

/** Keep the exact side counts and price available without squeezing the
 * figures or moving a touch target. A new fill takes precedence briefly. */
function rowDescription(coin: PhoneCoin, pop: TradePop | null | undefined) {
  if (pop) return tradeDescription(pop);
  const price = coin.priceUsd ? `Price ${readableUsdPrice(coin.priceUsd)}` : null;
  const recent = coin.activity?.recentVolume;
  const sides = coin.activity?.tradeSides;
  const counts = sides && (shownCount(sides.buys) || shownCount(sides.sells)) ? sides.label : null;
  return [price, recent?.zero ? null : recent?.label, counts].filter(Boolean).join(", ") || undefined;
}

type LinkProps = Readonly<{ coin: PhoneCoin; paid: boolean; className: string; enter?: number; pop?: TradePop | null; rank?: number; factsId?: string }>;

/**
 * The rich row's link: tile with its bonding ring, the ticker, one gray meta line, and the live market
 * cap and change. The price lives on the coin page: at this size it is a row of zeros nobody can say.
 * The meta line is held to one row (`oneLine`), as the desktop row and the board both hold it: a busy
 * coin carries links, age, holders, volume, buys, sells and liquidity, and left to wrap it stood four
 * lines tall and broke the lane (2026-12-10). About 140px carries that line here, so the row ranks
 * the coin's own figures and shows the best one or two, with the rest taking turns in the last slot
 * (`compact`). Buys and sells stay off it whatever they rank, being wider than the whole line, and
 * so does the five-minute holder move; both are on the coin page. The links go last (`trail`), and
 * a rotating line holds them still rather than letting a wider figure push them off and a narrower
 * one bring them back.
 * A never-traded coin's meta line is its `First buy` tap (`firstBuy`), beside the link, not in it.
 */
function RichLink({ coin, paid, className, enter, pop, rank, factsId, held = false, showAge, firstBuy }: LinkProps & Readonly<{ held?: boolean; showAge: boolean; firstBuy?: FirstBuyPress }>) {
  const { marketCap, change } = useFigures(coin, Boolean(pop));
  const id = useId();
  const verificationId = coin.verified ? id + "-verification" : undefined;
  return (
    <div className={className} data-enter={enter}>
      <TradeFlash pop={pop} />
      <Link {...phoneCoinLink(coin)} aria-description={rowDescription(coin, pop)} aria-labelledby={[id + "-main", verificationId, id + "-figures", id + "-facts", factsId].filter(Boolean).join(" ")} className={styles.rowLink} />
      <RowTile coin={coin} form={rank ? "line" : "rich"} verificationId={verificationId} />
      <span className="k-row-main" id={id + "-main"}>
        <span className="lr-l1">
          <span className="lr-tk" data-long={coin.symbol.length > 14 || undefined}><Ticker bare symbol={coin.symbol} /><span className="vh">, {coin.name}</span></span>
          {paid && <PaidMark />}
          {!rank && coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
          {coin.hot ? <HotTag form="phone" /> : null}
        </span>
        <RichByline coin={coin} firstBuy={firstBuy} held={held} pop={pop} rank={rank} showAge={showAge} />
        {!rank && !coin.presale && <RowSignals coin={coin} phone />}
      </span>
      {coin.presale && !marketCap ? <SaleRaiseFigures className={styles.figures} id={id + "-figures"} presale={coin.presale} /> : <span className={clsx("num lr-end", styles.figures)} id={id + "-figures"}>
        {marketCap ? <span aria-hidden="true" className="lr-mc">{marketCap}</span> : null}
        {change}
      </span>}
      <RichLabel coin={coin} id={id + "-facts"} showAge={showAge || Boolean(rank)} />
    </div>
  );
}

function RichByline({ coin, firstBuy, held, pop, rank, showAge }: Pick<LinkProps, "coin" | "rank" | "pop"> & Readonly<{
  held: boolean; showAge: boolean; firstBuy?: FirstBuyPress;
}>) {
  if (rank) return <RankByline coin={coin} firstBuy={firstBuy} pop={pop} rank={rank} />;
  const progress = progressLead(!showAge || Boolean(coin.presale), coin.progress, coin.activity?.firstBuy);
  return <CoinMeta board lead={coin.presale ? <PresaleLead>{progress}</PresaleLead> : progress}
    pop={pop} activity={coin.activity} age={held || !showAge ? null : coin.age} compact holderChange={coin.holderChange} holders={coin.presale?.backers ?? coin.holders}
    onFirstBuy={firstBuy} oneLine standout={coin.standout} tight={held} trail={hasLinks(coin.links) ? <Links links={coin.links} /> : null} />;
}

/** The graduated line row's link: ticker first, with the full name available to screen readers. */
function LineLink({ coin, paid, className, enter, pop, rank, factsId, held = false }: LinkProps & Readonly<{ held?: boolean }>) {
  const { marketCap, change } = useFigures(coin, Boolean(pop));
  const id = useId();
  const verificationId = coin.verified ? id + "-verification" : undefined;
  return (
    <div className={className} data-enter={enter}>
      <TradeFlash pop={pop} />
      <Link {...phoneCoinLink(coin)} aria-description={rowDescription(coin, pop)} aria-labelledby={[id + "-main", verificationId, id + "-figures", id + "-facts", factsId].filter(Boolean).join(" ")} className={styles.rowLink} />
      <RowTile coin={coin} form="line" verificationId={verificationId} />
      <span className="k-row-main" id={id + "-main"}>
        <span className="k-row-title k-name">
          <span><Ticker bare symbol={coin.symbol} /><span className="vh">, {coin.name}</span></span>
          {paid && <PaidMark />}
          {!rank && coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
        </span>
        {/* Held here too: this lane never had an age to give up, so before this it pinned its leader
            and left the rest on the clipped line — `Vol` alone, at every width from 320 to 440px. */}
        {rank ? <RankByline coin={coin} pop={pop} rank={rank} /> : <CoinMeta board pop={pop} activity={coin.activity} compact holderChange={coin.holderChange} holders={coin.holders} oneLine standout={coin.standout} tight={held} />}
        {!rank && <RowSignals coin={coin} phone />}
      </span>
      <span className={clsx("num lr-end", styles.figures)} id={id + "-figures"}>
        {marketCap ? (
          <span className="lr-mc">
            <span className="vh">Market cap </span>
            <span aria-hidden="true">{marketCap}</span>
            <span className="vh">{coin.marketCap}</span>
          </span>
        ) : null}
        {change}
      </span>
      <LineLabel coin={coin} id={id + "-facts"} />
    </div>
  );
}

function RankByline({ coin, firstBuy, pop, rank }: Readonly<{ coin: PhoneCoin; firstBuy?: FirstBuyPress; pop?: TradePop | null; rank: number }>) {
  const cue = coin.activity?.firstBuy ? coin.activity : undefined;
  return <CoinMeta activity={cue} age={coin.age} compact lead={cue && firstBuy ? null : <span className="num">#{rank}</span>}
    oneLine onFirstBuy={firstBuy} pop={pop} trail={hasLinks(coin.links) ? <Links links={coin.links} /> : null} />;
}

function RowTile({ coin, form, verificationId }: Readonly<{ coin: PhoneCoin; form: Extract<TileRingForm, "line" | "rich">; verificationId?: string }>) {
  return (
    <span className={styles.tile} data-coin-tile="">
      <TileRing form={form} progress={coin.progress} src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.key} />
      {verificationId ? (
        <span className={styles.verified} data-coin-check="">
          <VerifiedMark labelled={false} size="s" />
          <span className="vh" id={verificationId}>{VERIFIED_MARK_LABEL}</span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * The market cap and change, rolling only the digits a live update changed. A figure nobody knows yet
 * shows nothing: a dash or a "New" in a number column reads as a broken board.
 */
function useFigures(coin: PhoneCoin, tradeVisible: boolean) {
  const before = useBefore(coin);
  const tick = coin.tick ?? 0;
  return {
    // A market cap or rise at the top of its lane is bold (`laneStandouts`).
    marketCap: coin.marketCap ? <span className={coin.standout?.marketCap ? standout.emphasis : undefined}><RollText before={tradeVisible ? undefined : before.marketCap} text={coin.marketCap} tick={tick} /></span> : null,
    change: coin.change ? <Delta before={tradeVisible ? undefined : before.change} className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined} digits dir={coin.change.dir} hidden text={coin.change.text} tick={tick} /> : null,
  };
}

function hasLinks(links: PhoneCoin["links"]): boolean {
  return Boolean(links.x || links.web || links.telegram);
}

/** The coin's links as small glyphs; the row's label names them, the coin page opens them. */
function Links({ links }: Readonly<{ links: PhoneCoin["links"] }>) {
  if (!links.x && !links.web && !links.telegram) return null;
  return (
    <span aria-hidden="true" className="lr-soc">
      {links.x ? <LinkGlyph kind="x" /> : null}
      {links.web ? <LinkGlyph kind="web" /> : null}
      {links.telegram ? <LinkGlyph kind="telegram" /> : null}
    </span>
  );
}

/** What the rich row says after the ticker and name: ", market cap $9.4K, up 1.8%, 2m old, on X, hot". */
function RichLabel({ coin, id, showAge }: Readonly<{ coin: PhoneCoin; id: string; showAge: boolean }>) {
  const change = coin.change ? `${spokenChange(coin.change)} over ${coin.changePeriod ?? "24 hours"}` : null;
  const tail = [...missingFigureWords(coin), showAge && coin.age ? `${coin.age} old` : null, spokenLinks(coin.links), coin.hot ? "hot" : null].filter(Boolean);
  return (
    <span className="vh" id={id}>
      {coin.marketCap ? <>, market cap <span>{coin.marketCap}</span></> : null}
      {change ? <>, <span>{change}</span></> : null}
      {coin.presale ? <span>{`, ${saleRaiseWords(coin.presale, coin.progress).join(", ")}`}</span>
        : !showAge && coin.progress !== null ? <span>{`, Bonding ${bondingPercent(coin.progress)}%`}</span> : null}
      {tail.length ? <span>{`, ${tail.join(", ")}`}</span> : null}
    </span>
  );
}

/** What the line row says after its market cap: ", 24 hours +3.8%, 2h ago". */
function LineLabel({ coin, id }: Readonly<{ coin: PhoneCoin; id: string }>) {
  const missing = missingFigureWords(coin);
  if (!coin.change && !coin.age && !missing.length) return null;
  return (
    <span className="vh" id={id}>
      {coin.change ? <>, <span>{`${coin.changePeriod ?? "24 hours"} ${coin.change.text}`}</span></> : null}
      {missing.length ? <span>{`, ${missing.join(", ")}`}</span> : null}
      {coin.age ? <span>{`, ${coin.age} ago`}</span> : null}
    </span>
  );
}
