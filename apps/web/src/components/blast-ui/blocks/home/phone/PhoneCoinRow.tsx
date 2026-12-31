"use client";

import { PaidMark, useTrendingPosition } from "../PaidMark.tsx";

import { RowFollow } from "../RowFollow.tsx";
import { RowSignals } from "../RowSignals.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";

import { useConfirmedBuy } from "../use-confirmed-buy.ts";

import { TradeRise } from "../TradeRise.tsx";
import clsx from "clsx";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useId, useRef } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { CautionMark, HotTag, VERIFIED_MARK_LABEL, VerifiedMark } from "../../../kit/Tag.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { bondingPercent, TileRing, type TileRingForm } from "../../../kit/Tile.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import type { FirstBuyPress } from "../CoinActivity.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { readableUsdPrice } from "../../../../../lib/market-format.ts";
import { leadFigure, missingFigureWords, moveFigure, shownCount, tradeDescription, type TradePop } from "../desktop/coin.ts";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { phoneCoinLink, quickBuyLabel, spokenMove, spokenLinks, useBefore, type PhoneCoin, type PhoneLane, type PhoneQuickBuy } from "./coin.ts";
import { GlobeIcon, TelegramIcon, XLogo } from "../../../Icons.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import styles from "./PhoneCoinRow.module.css";
import standout from "../Standout.module.css";
import { shownVolume } from "../card-figures.ts";
import { holdersLabel } from "../holder-count-text.ts";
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
  /** A row that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
  /** Only the Trending list and its Following filter show ranks and aligned activity. A coin that left the list has no rank. */
  trending?: Readonly<{ rank?: number; blast: boolean; byHolders?: boolean }>;
  detailsPending?: boolean;
  pinned?: boolean;
  /** Sell beside the bolt, as on the grid card; the row shows it only while the trader holds the coin. */
  quickSell?: QuickSellControl;
}>;

function rowClass(lane: PhoneLane, enter?: number) {
  return clsx("k-row m", styles.row, lane !== "graduated" && "lr-rich",
    enter !== undefined && ["k-new", styles.enter]);
}

function TrendingFacts({ coin, blast, id }: Readonly<{ coin: PhoneCoin; blast: boolean; id: string }>) {
  return <span className="vh" id={id}>
    {coin.holders ? holdersLabel(coin.holders) : null} {launchStage(coin, blast)}
    {coin.sparkPeriod && hasSpark(coin.spark) ? ` Trend ${coin.sparkSpan ?? coin.sparkPeriod}` : null}
  </span>;
}

/** A phone Home row. The quick buy is a separate button. */
export function PhoneCoinRow({ coin, lane, quickBuy, onQuickBuy, busy = false, pop, bought = 0, enter, trending, detailsPending, quickSell, pinned = false }: PhoneCoinRowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  useConfirmedBuy(wrap, bought);
  const factsId = useId();
  const { paid, rank } = useTrendingPosition(coin.key, trending?.rank);
  const link = { coin, paid, className: rowClass(lane, enter), enter, pop, rank, factsId: trending ? factsId : undefined, byHolders: trending?.byHolders };
  // `First buy` uses the row's quick-buy action.
  const firstBuy: FirstBuyPress | undefined = coin.activity?.firstBuy && quickBuy
    ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: () => { if (!busy) onQuickBuy(coin); }, signs: quickBuy.signs, busy }
    : undefined;

  const sell = useCardSell(coin.name, quickSell, pinned);
  const bolt = quickBuy ? (
    <QuickBuy amount={quickBuy.amount} busy={busy} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes} disabled={!quickBuy.enough && !quickBuy.routes} form="phone" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs} presale={Boolean(coin.presale)} onIntent={quickBuy.onIntent}
      onClick={() => {
        if (!busy) onQuickBuy(coin);
      }} />
  ) : null;

  return (
    <div className={clsx("m-qbw", styles.wrap)} data-trending={trending ? "" : undefined} data-details-pending={detailsPending || undefined} data-sell={sell ? "" : undefined} ref={wrap}>
      {lane === "graduated" ? <LineLink {...link} held={Boolean(sell)} /> : <RichLink {...link} firstBuy={firstBuy} held={Boolean(sell)} showAge={lane === "new"} />}
      <div className={clsx(styles.actions, tradeStyles.phoneActions)}>
        {sell ? <span className={styles.sell}>{sell}</span> : null}
        {bolt}
      </div>
      {trending && <TrendingFacts coin={coin} blast={trending.blast} id={factsId} />}
    </div>
  );
}

/** Keep the exact side counts and price available without squeezing the
 * figures or moving a touch target. A new fill takes precedence briefly. */
function rowDescription(coin: PhoneCoin, pop: TradePop | null | undefined, trending: boolean, paid: boolean) {
  if (pop) return tradeDescription(pop);
  // A row that leads with its price has said it already.
  const price = coin.priceUsd && coin.soloPrice === undefined ? `Price ${readableUsdPrice(coin.priceUsd)}` : null;
  const recent = coin.activity?.recentVolume;
  const sides = coin.activity?.tradeSides;
  const counts = sides && (shownCount(sides.buys) || shownCount(sides.sells)) ? sides.label : null;
  const volume = trending ? shownVolume(coin.activity)?.label : null;
  const liquidity = trending ? coin.activity?.liquidity?.label : null;
  return [paid ? "Boosted" : null, price, volume, liquidity, recent?.zero ? null : recent?.label, counts].filter(Boolean).join(", ") || undefined;
}

type LinkProps = Readonly<{ coin: PhoneCoin; paid: boolean; className: string; enter?: number; pop?: TradePop | null; rank?: number; factsId?: string; byHolders?: boolean }>;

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
function RichLink({ byHolders, coin, paid, className, enter, pop, rank, factsId, held = false, showAge, firstBuy }: LinkProps & Readonly<{ held?: boolean; showAge: boolean; firstBuy?: FirstBuyPress }>) {
  const { marketCap, change } = useFigures(coin, Boolean(pop));
  const id = useId();
  const verificationId = coin.verified || coin.verifiedCommunity ? id + "-verification" : undefined;
  return (
    <div className={className} data-enter={enter}>
      <Link {...phoneCoinLink(coin)} aria-description={rowDescription(coin, pop, Boolean(factsId), paid)} aria-labelledby={[id + "-main", verificationId, id + "-figures", id + "-facts", factsId].filter(Boolean).join(" ")} className={styles.rowLink} />
      <RowTile coin={coin} form="rich" verificationId={verificationId} />
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      <span className="k-row-main" id={id + "-main"}>
        <span className="lr-l1">
          <span className="lr-tk" data-long={coin.symbol.length > 14 || undefined}><Ticker bare symbol={coin.symbol} /><span className="vh">, {coin.name}</span></span>
          {rank && <span className={clsx("num", styles.rank)}>#{rank}</span>}
          {coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
          <RowFollow className={clsx(styles.copy, styles.follow)} coin={coin} />
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
          {coin.hot ? <HotTag form="phone" /> : null}
        </span>
        <RichByline byHolders={byHolders} coin={coin} firstBuy={firstBuy} held={held} showAge={showAge} />
      </span>
      {!coin.presale && <RowSignals coin={coin} phone />}
      {coin.presale && !marketCap ? <SaleRaiseFigures className={styles.figures} id={id + "-figures"} pop={pop} presale={coin.presale} /> : <span className={clsx("num lr-end", styles.figures)} id={id + "-figures"}>
        {marketCap ? <span aria-hidden="true" className="lr-mc">{marketCap}<TradeRise pop={pop} /></span> : <TradeRise pop={pop} />}
        {change}
      </span>}
      <RichLabel coin={coin} id={id + "-facts"} showAge={showAge || Boolean(rank)} />
    </div>
  );
}

function RichByline({ byHolders, coin, firstBuy, held, showAge }: Pick<LinkProps, "byHolders" | "coin"> & Readonly<{
  held: boolean; showAge: boolean; firstBuy?: FirstBuyPress;
}>) {
  const progress = progressLead(!showAge || Boolean(coin.presale), coin.progress, coin.activity?.firstBuy);
  return <CoinMeta board byHolders={byHolders} lead={coin.presale ? <PresaleLead allowlisted={coin.presale.allowlisted}>{progress}</PresaleLead> : progress}
    activity={coin.activity} age={coin.presale?.clock ?? (showAge ? coin.age : null)} compact holderChange={coin.holderChange} backers={coin.presale?.backers} holders={coin.holders}
    onFirstBuy={firstBuy} oneLine standout={coin.standout} tight={held} trail={hasLinks(coin.links) ? <Links links={coin.links} /> : null} />;
}

/** The graduated line row's link: ticker first, with the full name available to screen readers. */
function LineLink({ byHolders, coin, paid, className, enter, pop, rank, factsId, held = false }: LinkProps & Readonly<{ held?: boolean }>) {
  const { marketCap, change } = useFigures(coin, Boolean(pop));
  const id = useId();
  const verificationId = coin.verified || coin.verifiedCommunity ? id + "-verification" : undefined;
  return (
    <div className={className} data-enter={enter}>
      <Link {...phoneCoinLink(coin)} aria-description={rowDescription(coin, pop, Boolean(factsId), paid)} aria-labelledby={[id + "-main", verificationId, id + "-figures", id + "-facts", factsId].filter(Boolean).join(" ")} className={styles.rowLink} />
      <RowTile coin={coin} form="line" verificationId={verificationId} />
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      <span className="k-row-main" id={id + "-main"}>
        <span className="k-row-title k-name">
          <span><Ticker bare symbol={coin.symbol} /><span className="vh">, {coin.name}</span></span>
          {rank && <span className={clsx("num", styles.rank)}>#{rank}</span>}
          {coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
          <RowFollow className={clsx(styles.copy, styles.follow)} coin={coin} />
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
        </span>
        {/* Held here too: this lane never had an age to give up, so before this it showed one figure
            and left the rest on the clipped line — `Vol` alone, at every width from 320 to 440px. */}
        <CoinMeta board byHolders={byHolders} activity={coin.activity} compact holderChange={coin.holderChange} holders={coin.holders} oneLine standout={coin.standout} tight={held} />
      </span>
      <RowSignals coin={coin} phone />
      <span className={clsx("num lr-end", styles.figures)} id={id + "-figures"}>
        {marketCap ? (
          <span className="lr-mc">
            <span className="vh">{coin.held ? "Yours worth " : coin.marketCap ? "Market cap " : "Price "}</span>
            <span aria-hidden="true">{marketCap}</span>
            <span className="vh">{leadFigure(coin)?.text}</span>
            <TradeRise pop={pop} />
          </span>
        ) : <TradeRise pop={pop} />}
        {change}
      </span>
      <LineLabel coin={coin} id={id + "-facts"} />
    </div>
  );
}

function RowTile({ coin, form, verificationId }: Readonly<{ coin: PhoneCoin; form: Extract<TileRingForm, "line" | "rich">; verificationId?: string }>) {
  return (
    <span className={styles.tile} data-coin-tile="">
      <TileRing form={form} progress={coin.progress} progressWord={coin.presale && "Raised"} src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.address ?? coin.key} />
      {verificationId ? (
        <span className={styles.verified} data-coin-check="">
          <VerifiedMark labelled={false} size="s" />
          <span className="vh" id={verificationId}>{coin.verifiedCommunity ? "Verified community" : VERIFIED_MARK_LABEL}</span>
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
  const before = useBefore(coin, tradeVisible);
  const lead = leadFigure(coin);
  const move = moveFigure(coin);
  return {
    // A market cap or rise at the top of its lane is bold (`laneStandouts`).
    marketCap: lead ? <span className={clsx(styles.cap, coin.standout?.marketCap && standout.emphasis)}>{coin.thinCap ? <CautionMark say={coin.thinCap} /> : null}<RollText before={before.marketCap} text={lead.text} tick={before.tick} /></span> : null,
    change: move ? <Delta before={before.change} className={coin.standout?.change && move.dir === "up" ? standout.emphasis : undefined} digits dir={move.dir} hidden period={move.period} text={move.text} tick={before.tick} /> : null,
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
      {links.x ? <XLogo size={13} /> : null}
      {links.web ? <GlobeIcon size={13} strokeWidth={2} /> : null}
      {links.telegram ? <TelegramIcon size={13} strokeWidth={2} /> : null}
    </span>
  );
}

/** What the rich row says after the ticker and name: ", market cap $9.4K, up 1.8%, 2m old, on X, hot". */
function RichLabel({ coin, id, showAge }: Readonly<{ coin: PhoneCoin; id: string; showAge: boolean }>) {
  const lead = leadFigure(coin);
  const change = spokenMove(coin, "over");
  const tail = [...(coin.presale ? [] : missingFigureWords(coin)), showAge && coin.age ? `${coin.age} old` : null, spokenLinks(coin.links), coin.hot ? "hot" : null].filter(Boolean);
  return (
    <span className="vh" id={id}>
      {lead ? <>, {lead.word} <span>{lead.text}</span></> : null}
      {coin.thinCap ? <span>{`, ${coin.thinCap}`}</span> : null}
      {change ? <>, <span>{change}</span></> : null}
      {coin.presale ? <span>{`, ${saleRaiseWords(coin.presale, coin.progress, !coin.presale.backers).join(", ")}`}</span>
        : !showAge && coin.progress !== null ? <span>{`, Bonding ${bondingPercent(coin.progress)}%`}</span> : null}
      {tail.length ? <span>{`, ${tail.join(", ")}`}</span> : null}
    </span>
  );
}

/** What the line row says after its market cap: ", 24 hours +3.8%, 2h ago". */
function LineLabel({ coin, id }: Readonly<{ coin: PhoneCoin; id: string }>) {
  const missing = missingFigureWords(coin);
  const move = coin.held?.gain === undefined ? coin.change && `${coin.changePeriod ?? "24 hours"} ${coin.change.text}` : spokenMove(coin, "over");
  if (!move && !coin.age && !missing.length && !coin.thinCap) return null;
  return (
    <span className="vh" id={id}>
      {move ? <>, <span>{move}</span></> : null}
      {missing.length ? <span>{`, ${missing.join(", ")}`}</span> : null}
      {coin.age ? <span>{`, ${coin.age} ago`}</span> : null}
      {coin.thinCap ? <span>{`, ${coin.thinCap}`}</span> : null}
    </span>
  );
}
