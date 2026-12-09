"use client";

import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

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
import { Ticker } from "../../../Ticker.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { CoinLinks } from "./CoinLinks.tsx";
import { popView, quickBuyLabel, quickBuyTip, rowLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "./DesktopQuickTrade.module.css";
import type { FirstBuyPress } from "../CoinActivity.tsx";
import styles from "./DesktopCoinRow.module.css";
import standout from "../Standout.module.css";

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
 * A desktop Home lane row (`CoinRow`). The quick buy floats in on hover or keyboard focus (kit.css).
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
    <div className={clsx("k-qb", tradeStyles.dock, quickSell && tradeStyles.row)} data-t={coin.symbol} ref={wrap}>
      {pop && bubble ? (
        // Keyed by the trade, so each new trade replays the bubble and an unrelated render never does.
        <span aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span>
      ) : null}
      <CoinRow arrived={arrived} before={before} coin={coin} firstBuy={firstBuy} lane={lane} tick={tick} />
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
        tip={quickBuyTip(quickBuy, true)} onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </QuickBuyDock>
  );
}

type Before = Readonly<{ marketCap?: string; change?: string }>;

type RowProps = Readonly<{ coin: DesktopCoin; before: Before; tick: number; arrived?: string; lane: DesktopLaneKey }>;

/**
 * One row for every lane: one stretched link to the coin, the ringed tile with the verified check
 * on its corner, the ticker once with copy and the coin's own links beside it, one gray meta line,
 * and the live market cap and change. The name is not drawn: beside the ticker it repeated itself
 * ("Blast Cat / BCAT") and pushed Graduated rows to three lines (Jose, 2026-12-08); the link's
 * label and the coin page still say it. Graduated keeps its day chart and leaves out the age.
 */
function CoinRow({ coin, before, tick, arrived, lane, firstBuy }: RowProps & Readonly<{ firstBuy?: FirstBuyPress }>) {
  const graduated = lane === "graduated";
  return (
    <div className={clsx("k-row lr2", arrived)}>
      <Link aria-label={rowLabel(coin, lane !== "graduating")} className="lr2-lnk" href={coin.href} />
      <span className={styles.tile}>
        <TileRing form="desktop" progress={graduated ? null : coin.progress} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
        {coin.verified ? <span className={styles.verified}><VerifiedMark href={coin.href} size="s" tip /></span> : null}
      </span>
      <span className="k-row-main">
        <span className={clsx("lr2-l1", styles.line)}>
          <b className={styles.ticker}><Ticker bare symbol={coin.symbol} /></b>
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
          <CopyControl aria-label={`Copy ${coin.name} address`} value={coin.address} />
          <CoinLinks className="lr2-so" coin={coin} />
          {coin.hot ? <HotTag form="desktop" /> : null}
        </span>
        <CoinMeta activity={coin.activity} age={lane === "new" ? coin.age : null} holderChange={coin.holderChange} holders={coin.holders} onFirstBuy={firstBuy} oneLine standout={coin.standout} />
      </span>
      {graduated && hasSpark(coin.spark) ? <Sparkline form="row" trend={coin.sparkTrend} values={coin.spark} /> : null}
      <span aria-hidden="true" className="num lr-end">
        {/* A figure nobody knows yet shows nothing: a dash or "New" in a number column reads as broken. */}
        {coin.marketCap ? <span className={clsx("lr-mc", coin.standout?.marketCap && standout.pink)}><RollText before={before.marketCap} text={coin.marketCap} tick={tick} /></span> : null}
        {coin.change ? <Delta before={before.change} className={clsx(coin.standout?.change && coin.change.dir === "up" && standout.pink)} digits dir={coin.change.dir} flash text={coin.change.text} tick={tick} /> : null}
      </span>
    </div>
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
