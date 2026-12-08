"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useRef, useState, type RefObject } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy, QuickBuyDock } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { CoinLinks } from "./CoinLinks.tsx";
import { popView, quickBuyLabel, rowLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "./DesktopQuickTrade.module.css";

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
 * link to the coin, the ringed tile, ticker, copy, verified and HOT, one gray meta line (links, age,
 * holders, volume), and the live market cap and change. No price: at this size it is a row of zeros. Graduated draws the line row with its day chart and chevron;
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
  return (
    <div className={clsx("k-qb", tradeStyles.dock, quickSell && tradeStyles.row)} data-t={coin.symbol} ref={wrap}>
      {pop && bubble ? (
        // Keyed by the trade, so each new trade replays the bubble and an unrelated render never does.
        <span aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span>
      ) : null}
      {lane === "graduated"
        ? <LineRow arrived={arrived} before={before} coin={coin} tick={tick} />
        : <RichRow arrived={arrived} before={before} coin={coin} showAge={lane === "new"} tick={tick} />}
      <RowQuickBuy busy={busy} coin={coin} onQuickBuy={onQuickBuy} quickBuy={quickBuy} quickSell={quickSell} />
    </div>
  );
}

function RowQuickBuy({ busy, coin, onQuickBuy, quickBuy, quickSell }: Pick<DesktopCoinRowProps, "busy" | "coin" | "onQuickBuy" | "quickBuy" | "quickSell">) {
  if (!quickBuy) return null;
  return (
    <QuickBuyDock place="row">
      <QuickBuy amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.amount ? quickBuy.coin : undefined}
        disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs}
        onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </QuickBuyDock>
  );
}

type Before = Readonly<{ marketCap?: string; change?: string }>;

type RowProps = Readonly<{ coin: DesktopCoin; before: Before; tick: number; arrived?: string }>;

function RichRow({ coin, before, tick, arrived, showAge }: RowProps & Readonly<{ showAge: boolean }>) {
  return (
    <div className={clsx("k-row lr2", arrived)}>
      <Link aria-label={rowLabel(coin, showAge)} className="lr2-lnk" href={coin.href} />
      <TileRing form="desktop" progress={coin.progress} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
      <span className="k-row-main">
        <span className="lr2-l1">
          <b><span>{coin.symbol}</span></b>
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
          {coin.verified ? <VerifiedMark size="s" /> : null}
          {coin.hot ? <HotTag form="desktop" /> : null}
        </span>
        <CoinMeta activity={coin.activity} age={showAge ? coin.age : null} holderChange={coin.holderChange} holders={coin.holders}
          lead={Object.values(coin.links).some(Boolean) ? <span className="lr2-l2"><CoinLinks className="lr2-so" coin={coin} /></span> : null} />
      </span>
      <span aria-hidden="true" className="num lr-end">
        {/* A figure nobody knows yet shows nothing: a dash or "New" in a number column reads as broken. */}
        {coin.marketCap ? <span className="lr-mc"><RollText before={before.marketCap} text={coin.marketCap} tick={tick} /></span> : null}
        {coin.change ? <Delta before={before.change} digits dir={coin.change.dir} flash text={coin.change.text} tick={tick} /> : null}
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
        </span>
        <CoinMeta activity={coin.activity} holderChange={coin.holderChange} holders={coin.holders} lead={<span className="ps-tk"><span>{coin.symbol}</span></span>} />
      </span>
      {hasSpark(coin.spark) ? <Sparkline form="row" trend={coin.sparkTrend} values={coin.spark} /> : null}
      <span className="num lr-end">
        {coin.marketCap ? (
          <span className="lr-mc">
            <span className="vh">Market cap </span>
            <span aria-hidden="true"><RollText before={before.marketCap} text={coin.marketCap} tick={tick} /></span>
            <span className="vh"><span>{coin.marketCap}</span></span>
          </span>
        ) : null}
        {coin.change ? <Delta before={before.change} digits dir={coin.change.dir} hidden text={coin.change.text} tick={tick} /> : null}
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
