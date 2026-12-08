"use client";

import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";

import { readableUsdPrice } from "../../../../../lib/market-format.ts";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { Price } from "../../../kit/Price.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { CoinActivity, type FirstBuyPress } from "../CoinActivity.tsx";
import { HolderCount } from "../HolderCount.tsx";
import { missingChange, missingMarketCap, missingPrice, popView, type TradePop } from "../desktop/coin.ts";
import { quickBuyLabel, spokenChange, spokenLinks, useBefore, type PhoneCoin, type PhoneLane, type PhoneQuickBuy } from "./coin.ts";
import { LinkGlyph } from "./phone-icons.tsx";
import styles from "./PhoneCoinRow.module.css";

/** How long a bought row wobbles: the board's `hm-shake` runs 600 ms. */
const SHAKE_MS = 650;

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
  /** The latest trade on this coin; a new `id` pops its bubble once beside the market cap. */
  pop?: TradePop | null;
  /** Counts the user's own finished buys of this coin; each new count wobbles the row once. */
  bought?: number;
  /** The lane's arrival count when this coin just landed on top; its parity replays the slide-in. */
  arrival?: number;
  /** A row that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
  showChart?: boolean;
  detailsPending?: boolean;
}>;

/** A phone Home row. The quick buy is a separate button. */
export function PhoneCoinRow({ coin, lane, quickBuy, onQuickBuy, busy = false, pop, bought = 0, arrival, enter, showChart, detailsPending }: PhoneCoinRowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  useShake(wrap, bought);
  const row = [
    "k-row m",
    styles.row,
    lane === "graduated" ? "" : "lr-rich",
    enter === undefined ? "" : `k-new ${styles.enter}`,
    arrival ? (arrival % 2 ? "arr-a" : "arr-b") : "",
  ].filter(Boolean).join(" ");
  const chart = showChart && hasSpark(coin.spark) ? <Sparkline form="phone-row" values={coin.spark} /> : null;
  const link = { coin, className: row, enter, pop, chart };
  // A never-traded coin's `First buy` is the row's ⚡ tap, as on the card.
  const firstBuy: FirstBuyPress | undefined = coin.activity?.firstBuy && quickBuy
    ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: () => { if (!busy) onQuickBuy(coin); } }
    : undefined;

  return (
    <div className={`m-qbw ${styles.wrap}`} data-details-pending={detailsPending || undefined} ref={wrap}>
      {lane === "graduated" ? <LineLink {...link} /> : <RichLink {...link} firstBuy={firstBuy} showAge={lane === "new"} />}
      {quickBuy ? (
        <QuickBuy amount={quickBuy.amount} busy={busy} coin={quickBuy.coin} disabled={!quickBuy.enough} form="phone" label={quickBuyLabel(quickBuy, coin.name)}
          onClick={() => {
            if (!busy) onQuickBuy(coin);
          }} />
      ) : null}
    </div>
  );
}

type LinkProps = Readonly<{ coin: PhoneCoin; className: string; enter?: number; pop?: TradePop | null; chart: ReactNode }>;

/** The rich row's link: tile with its bonding ring, ticker line, price line, live figures. */
function RichLink({ coin, className, enter, pop, chart, showAge, firstBuy }: LinkProps & Readonly<{ showAge: boolean; firstBuy?: FirstBuyPress }>) {
  const { marketCap, change } = useFigures(coin);
  const id = useId();
  return (
    <div className={className} data-enter={enter}>
      <Link aria-labelledby={[id + "-main", id + "-figures", id + "-facts"].join(" ")} className={styles.rowLink} href={coin.href} />
      <TileRing form="rich" progress={coin.progress} src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.key} />
      <span className="k-row-main" id={id + "-main"}>
        <span className="lr-l1">
          <span className="lr-tk">{coin.symbol}<span className="vh">, {coin.name}</span></span>
          {coin.verified ? <VerifiedMark /> : null}
          <HolderCount className={styles.holderCount} count={coin.holders} />
          {coin.hot ? <HotTag form="phone" /> : null}
        </span>
        <span className="k-row-sub lr-l2">
          {coin.priceUsd ? <Price form="phone" text={readableUsdPrice(coin.priceUsd)} /> : <NoFigure {...missingPrice(coin)} className="num" explain />}
          <Links links={coin.links} />
          {showAge && coin.age ? <span className="num">{coin.age}</span> : null}
        </span>
        <CoinActivity activity={coin.activity} holderChange={coin.holderChange} onFirstBuy={firstBuy} />
      </span>
      <span className={`num lr-end ${styles.figures}`} id={id + "-figures"}>
        <Pop pop={pop} />
        {marketCap ? <span aria-hidden="true" className="lr-mc">{marketCap}</span> : <NoFigure {...missingMarketCap(coin)} className="lr-mc" explain />}
        {change}
        {chart}
      </span>
      <RichLabel coin={coin} id={id + "-facts"} showAge={showAge} />
    </div>
  );
}

/** The graduated line row's link: plain tile, name, ticker and price, live figures. */
function LineLink({ coin, className, enter, pop, chart }: LinkProps) {
  const { marketCap, change } = useFigures(coin);
  const id = useId();
  return (
    <div className={className} data-enter={enter}>
      <Link aria-labelledby={[id + "-main", id + "-figures", id + "-facts"].join(" ")} className={styles.rowLink} href={coin.href} />
      <TileRing form="line" progress={coin.progress ?? "graduated"} src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.key} />
      <span className="k-row-main" id={id + "-main"}>
        <span className="k-row-title k-name">
          <span>{coin.name}</span>
          {coin.verified ? <VerifiedMark /> : null}
          <HolderCount className={styles.holderCount} count={coin.holders} />
        </span>
        <span className="k-row-sub">
          <span className="lr-tk">{coin.symbol}</span>
          {/* The separator carries its own class: the line is a flex row, which drops the spaces
              written around a child, and under 361px it goes with the ticker it separates. */}
          <span aria-hidden="true" className="k-sep">·</span>
          {/* A graduated coin has a price like any other, and its row already spoke one; only the eye was missing it. */}
          {coin.priceUsd ? <Price form="phone" text={readableUsdPrice(coin.priceUsd)} /> : <NoFigure {...missingPrice(coin)} className="num" explain />}
        </span>
        <CoinActivity activity={coin.activity} holderChange={coin.holderChange} />
      </span>
      <span className={`num lr-end ${styles.figures}`} id={id + "-figures"}>
        <Pop pop={pop} />
        {marketCap ? (
          <span className="lr-mc">
            <span className="vh">Market cap </span>
            <span aria-hidden="true">{marketCap}</span>
            <span className="vh">{coin.marketCap}</span>
          </span>
        ) : <NoFigure {...missingMarketCap(coin)} className="lr-mc" explain />}
        {change}
        {chart}
      </span>
      <LineLabel coin={coin} id={id + "-facts"} />
    </div>
  );
}

/** The market cap and change, rolling only the digits a live update changed. */
function useFigures(coin: PhoneCoin) {
  const before = useBefore(coin);
  const tick = coin.tick ?? 0;
  return {
    marketCap: coin.marketCap ? <RollText before={before.marketCap} text={coin.marketCap} tick={tick} /> : null,
    change: coin.change ? <Delta before={before.change} digits dir={coin.change.dir} hidden text={coin.change.text} tick={tick} /> : <NoFigure {...missingChange(coin)} explain />,
  };
}

/** The trade bubble. Keyed by the trade, so each new trade replays it and an unrelated render never does. */
function Pop({ pop }: Readonly<{ pop?: TradePop | null }>) {
  if (!pop) return null;
  const { tier, text } = popView(pop);
  return <i aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={tier} key={pop.id}>{text}</i>;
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
  const tail = [showAge && coin.age ? `${coin.age} old` : null, spokenLinks(coin.links), coin.hot ? "hot" : null].filter(Boolean);
  return (
    <span className="vh" id={id}>
      {coin.marketCap ? <>, market cap <span>{coin.marketCap}</span></> : null}
      {change ? <>, <span>{change}</span></> : null}
      {tail.length ? <span>{`, ${tail.join(", ")}`}</span> : null}
    </span>
  );
}

/** What the line row says after its market cap: ", 24 hours +3.8%, 2h ago". */
function LineLabel({ coin, id }: Readonly<{ coin: PhoneCoin; id: string }>) {
  if (!coin.change && !coin.age) return null;
  return (
    <span className="vh" id={id}>
      {coin.change ? <>, <span>{`${coin.changePeriod ?? "24 hours"} ${coin.change.text}`}</span></> : null}
      {coin.age ? <span>{`, ${coin.age} ago`}</span> : null}
    </span>
  );
}

/**
 * The user's own buy wobbles its row once (the board's `hm-shake`). Set from an effect so the
 * class comes off after the run and a re-render never replays it; kit.css drops it under reduced motion.
 */
function useShake(wrap: RefObject<HTMLDivElement | null>, bought: number) {
  const seen = useRef(bought);
  useEffect(() => {
    const node = wrap.current;
    if (bought === seen.current || !node) return;
    seen.current = bought;
    node.classList.add("hm-shake");
    const timer = setTimeout(() => node.classList.remove("hm-shake"), SHAKE_MS);
    return () => {
      clearTimeout(timer);
      node.classList.remove("hm-shake");
    };
  }, [bought, wrap]);
}
