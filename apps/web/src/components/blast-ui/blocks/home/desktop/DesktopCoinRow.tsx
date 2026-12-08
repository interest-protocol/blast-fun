"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useRef, useState, type RefObject } from "react";

import { readableUsdPrice } from "../../../../../lib/market-format.ts";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { Price } from "../../../kit/Price.tsx";
import { QuickBuy, QuickBuyDock } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { HolderCount } from "../HolderCount.tsx";
import { CoinLinks } from "./CoinLinks.tsx";
import { missingChange, missingMarketCap, missingPrice, popView, quickBuyLabel, rowLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "./DesktopQuickTrade.module.css";
import { CoinActivity, type FirstBuyPress } from "../CoinActivity.tsx";

/** How long the bought row shakes, as the board's `hm-shake`. */
const SHAKE_MS = 650;

export type DesktopLaneKey = "new" | "graduating" | "graduated";

export type DesktopCoinRowProps = Readonly<{
  coin: DesktopCoin;
  /** The lane it sits in: New shows the age; Graduated draws the line row with its chart and chevron. */
  lane: DesktopLaneKey;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own row). */
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  /** This row's buy is on its way. */
  busy?: boolean;
  onQuickBuy: QuickBuyPress;
  /** The latest trade on this coin; a new `id` pops its bubble once and shakes the row on a buy. */
  pop?: TradePop | null;
  /** The lane's arrival count when this coin just landed on top; its parity replays the slide-in. */
  arrival?: number;
}>;

/**
 * A desktop Home lane row. New and Graduating draw the rich row (`k-row lr2`): one stretched
 * link to the coin, the ringed tile, ticker, copy, verified and HOT, price, age and links, and
 * the live market cap and change. Graduated draws the line row with its day chart and chevron;
 * both links say one label (name, ticker, price, market cap, change, age); the line row keeps the
 * board's hidden text so its markup matches the board.
 * The quick buy floats in on hover or keyboard focus (kit.css).
 */
export function DesktopCoinRow({ coin, lane, quickBuy, quickSell, busy = false, onQuickBuy, pop, arrival }: DesktopCoinRowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const before = useBefore(coin, coin.tick ?? 0);
  useShake(wrap, pop);
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  const tick = coin.tick ?? 0;
  const bubble = pop ? popView(pop) : null;
  // A never-traded coin's `First buy` is the row's ⚡ press, as on the card.
  const firstBuy: FirstBuyPress | undefined = coin.activity?.firstBuy && quickBuy
    ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: (event) => onQuickBuy(coin, event.shiftKey) }
    : undefined;
  return (
    <div className={clsx("k-qb", quickSell && tradeStyles.row)} data-t={coin.symbol} ref={wrap}>
      {pop && bubble ? (
        // Keyed by the trade, so each new trade replays the bubble and an unrelated render never does.
        <span aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span>
      ) : null}
      {lane === "graduated"
        ? <LineRow arrived={arrived} before={before} coin={coin} tick={tick} />
        : <RichRow arrived={arrived} before={before} coin={coin} firstBuy={firstBuy} showAge={lane === "new"} tick={tick} />}
      <RowQuickBuy busy={busy} coin={coin} onQuickBuy={onQuickBuy} quickBuy={quickBuy} quickSell={quickSell} />
    </div>
  );
}

function RowQuickBuy({ busy, coin, onQuickBuy, quickBuy, quickSell }: Pick<DesktopCoinRowProps, "busy" | "coin" | "onQuickBuy" | "quickBuy" | "quickSell">) {
  if (!quickBuy) return null;
  return (
    <QuickBuyDock place="row">
      <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
        disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)}
        onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </QuickBuyDock>
  );
}

type Before = Readonly<{ marketCap?: string; change?: string }>;

type RowProps = Readonly<{ coin: DesktopCoin; before: Before; tick: number; arrived?: string }>;

function RichRow({ coin, before, tick, arrived, showAge, firstBuy }: RowProps & Readonly<{ showAge: boolean; firstBuy?: FirstBuyPress }>) {
  return (
    <div className={clsx("k-row lr2", arrived)}>
      <Link aria-label={rowLabel(coin, showAge)} className="lr2-lnk" href={coin.href} />
      <TileRing form="desktop" progress={coin.progress} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
      <span className="k-row-main">
        <span className="lr2-l1">
          <b><span>{coin.symbol}</span></b>
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
          {coin.verified ? <VerifiedMark size="s" /> : null}
          <HolderCount change={coin.holderChange} count={coin.holders} hidden />
          {coin.hot ? <HotTag form="desktop" /> : null}
        </span>
        <span className="lr2-l2">
          {coin.priceUsd ? <Price form="desktop" text={readableUsdPrice(coin.priceUsd)} /> : <NoFigure {...missingPrice(coin)} className="num" />}
          {showAge && coin.age ? <span className="num"><span>{coin.age}</span></span> : null}
          <CoinLinks className="lr2-so" coin={coin} />
        </span>
        <CoinActivity activity={coin.activity} onFirstBuy={firstBuy} />
      </span>
      <span aria-hidden="true" className="num lr-end">
        {coin.marketCap
          ? <span className="lr-mc"><RollText before={before.marketCap} text={coin.marketCap} tick={tick} /></span>
          : <NoFigure {...missingMarketCap(coin)} className="lr-mc" />}
        {coin.change
          ? <Delta before={before.change} digits dir={coin.change.dir} flash text={coin.change.text} tick={tick} />
          : <NoFigure {...missingChange(coin)} />}
      </span>
    </div>
  );
}

function LineRow({ coin, before, tick, arrived }: RowProps) {
  return (
    <Link aria-label={rowLabel(coin, true)} className={clsx("k-row", arrived)} href={coin.href}>
      <TileRing form="line" progress={coin.progress ?? "graduated"} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
      <span className="k-row-main">
        <span className="k-row-title k-name">
          <span><span>{coin.name}</span></span>
          {coin.verified ? <VerifiedMark /> : null}
          <HolderCount change={coin.holderChange} count={coin.holders} hidden />
        </span>
        <span className="k-row-sub ps-sub">
          <span className="ps-tk"><span>{coin.symbol}</span></span>
          {/* The separator carries its own class: the line is a flex row, which drops the
              spaces written around a child in the markup. */}
          <span aria-hidden="true" className="k-sep">·</span>
          {/* A graduated coin has a price like any other, and its row already spoke one; only the eye was missing it. */}
          {coin.priceUsd ? <Price form="desktop" text={readableUsdPrice(coin.priceUsd)} /> : <NoFigure {...missingPrice(coin)} className="num" />}
        </span>
        <CoinActivity activity={coin.activity} />
      </span>
      {hasSpark(coin.spark) ? <Sparkline form="row" values={coin.spark} /> : null}
      <span className="num lr-end">
        {coin.marketCap ? (
          <span className="lr-mc">
            <span className="vh">Market cap </span>
            <span aria-hidden="true"><RollText before={before.marketCap} text={coin.marketCap} tick={tick} /></span>
            <span className="vh"><span>{coin.marketCap}</span></span>
          </span>
        ) : <NoFigure {...missingMarketCap(coin)} className="lr-mc" />}
        {coin.change
          ? <Delta before={before.change} digits dir={coin.change.dir} hidden text={coin.change.text} tick={tick} />
          : <NoFigure {...missingChange(coin)} />}
      </span>
      {coin.change || coin.age ? (
        <span className="vh">
          {coin.change ? <>, <span>24 hours {coin.change.text}</span></> : null}
          {coin.age ? <span>, {coin.age} ago</span> : null}
        </span>
      ) : null}
      <svg aria-hidden="true" className="k-chev" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </Link>
  );
}

/**
 * The market cap and change as they stood before the latest `tick`, so a live update rolls only
 * the digits that moved. React's "previous render" pattern: state updated during render.
 */
function useBefore(coin: DesktopCoin, tick: number): Before {
  const now = { marketCap: coin.marketCap ?? undefined, change: coin.change?.text };
  const [seen, setSeen] = useState<Readonly<{ tick: number; now: Before; before: Before }>>({ tick, now, before: {} });
  if (seen.tick !== tick) {
    const next = { tick, now, before: seen.now };
    setSeen(next);
    return next.before;
  }
  return seen.before;
}

/**
 * A buy shakes its row once (the board's `hm-shake`), unless the pointer or focus is on the row,
 * where motion would fight the reader. kit.css drops the shake under reduced motion.
 */
function useShake(wrap: RefObject<HTMLDivElement | null>, pop: TradePop | null | undefined) {
  const id = pop?.side === "buy" ? pop.id : null;
  useEffect(() => {
    const node = wrap.current;
    if (id === null || !node || node.matches(":hover, :focus-within")) return;
    node.classList.add("hm-shake");
    const timer = setTimeout(() => node.classList.remove("hm-shake"), SHAKE_MS);
    return () => {
      clearTimeout(timer);
      node.classList.remove("hm-shake");
    };
  }, [id, wrap]);
}
