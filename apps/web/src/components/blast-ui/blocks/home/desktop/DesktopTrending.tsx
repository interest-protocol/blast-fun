"use client";

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy, QuickBuyDock } from "../../../kit/QuickBuy.tsx";
import { SortButton } from "../../../kit/SortButton.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting } from "./coin.ts";
import styles from "./DesktopTrending.module.css";

/** A column the table sorts by. */
export type TrendingColumn = "price" | "c1" | "c2" | "vol" | "mc" | "liq" | "hold" | "tx";

/** A change cell: what it shows ("+4.2%", "–" for a coin younger than the window) and says. */
/** A move over one window. `note` is set only when there is no move to show, and says why. */
export type TrendingChange = Readonly<{ text: string; dir: "up" | "down" | "flat"; say: string; note?: string }>;

export type DesktopTrendingRow = Readonly<{
  coin: DesktopCoin;
  /** Its place in the list as shown, from 1. */
  rank: number;
  /** Under the name: the ticker, and the age for a Blast coin ("PEPE · 2h"). */
  sub: string;
  /** Blast's own coin: the bolt tag after the name. */
  blast: boolean;
  /** The price as shown ("$0.0₄12"); the spoken price beside it. */
  price: Readonly<{ text: string; say: string }> | null;
  /** The change over the picked timeframe, and over the other one. */
  c1: TrendingChange | null;
  c2: TrendingChange | null;
  /** What the chart column says, e.g. "+12% over 24 hours". */
  chartSay: string;
  volume: string | null;
  liquidity?: string | null;
  holders: string | null;
  /** Trades in the window, with the buy share (0 to 100) for the bar. */
  trades: Readonly<{ text: string; buyPct: number | null; say: string }> | null;
  /** The bolt's amount; null leaves it out (the pay coin's own row). */
  quickBuy: QuickBuySetting | null;
  busy?: boolean;
}>;

export type DesktopTrendingProps = Readonly<{
  /** The table's name: "Trending coins, 1 hour". */
  label: string;
  /** The picked timeframe ("1h") and the second change column's ("24h"). */
  timeframe: string;
  other: string;
  /** Leave Liquidity out: no read carries it. */
  liquidity: boolean;
  rows: readonly DesktopTrendingRow[];
  sort: Readonly<{ key: TrendingColumn; asc: boolean }> | null;
  onSort: (key: TrendingColumn) => void;
  onQuickBuy: QuickBuyPress;
}>;

type Head = Readonly<{ key: TrendingColumn | null; label: string; cls: string; spoken?: string }>;

/**
 * Trending as the board's table (`tr-tbl`): rank, coin, price, the two changes, the chart (where the
 * quick buy floats in on hover or focus), volume, market cap, liquidity, holders and trades with the
 * buy and sell bar. Each figure header sorts: highest first, lowest first, then the list's order.
 * kit.css drops columns as the table narrows.
 */
/**
 * What the price line's column is called.
 *
 * It used to take the window it draws, and the window it draws is a day, which is also one of the
 * two change columns beside it: the table had two columns headed "24h", one a percentage and one a
 * line. The board calls it "7d", which would tell them apart, but the read thins a day's prices into
 * `HOME_SPARK_POINTS` and carries no week, so that word would print a day as a week. This one says
 * what the column is rather than when, which is the thing its neighbours do not say.
 */
const CHART_HEAD = "Chart";

export function DesktopTrending({ label, timeframe, other, liquidity, rows, sort, onSort, onQuickBuy }: DesktopTrendingProps) {
  const showLiquidity = liquidity && rows.some((row) => row.liquidity != null);
  const showHolders = rows.some((row) => row.holders !== null);
  const heads: readonly Head[] = [
    { key: "price", label: "Price", cls: "" },
    { key: "c1", label: timeframe, cls: "", spoken: `${timeframe} change` },
    { key: "c2", label: other, cls: " tr-c2", spoken: `${other} change` },
    { key: null, label: CHART_HEAD, cls: " tr-sp" },
    { key: "vol", label: `Volume ${timeframe}`, cls: " tr-vol" },
    { key: "mc", label: "Market cap", cls: "" },
    ...(showLiquidity ? [{ key: "liq", label: "Liquidity", cls: " tr-liq" } as const] : []),
    ...(showHolders ? [{ key: "hold", label: "Holders", cls: " tr-hold" } as const] : []),
    { key: "tx", label: "Trades", cls: " tr-tx" },
  ];
  return (
    // react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Responsive grid rows and cells keep explicit table semantics when tracks disappear.
    <div aria-label={label} className={clsx("tr-tbl", !showLiquidity && styles.noLiq, !showHolders && styles.noHold)} role="table">
      <div className="tr-hd" role="row">
        <span className="tr-h0" role="columnheader">#</span>
        <span role="columnheader">Coin</span>
        {heads.map((head) => head.key === null
          ? <span className={`tr-h${head.cls}`} key={head.label} role="columnheader">{head.label}</span>
          : <SortHead head={head as Head & { key: TrendingColumn }} key={head.key} onSort={onSort} sort={sort} />)}
      </div>
      {rows.map((row) => <TrendingRow key={row.coin.key} holders={showHolders} liquidity={showLiquidity} onQuickBuy={onQuickBuy} row={row} />)}
    </div>
  );
}

function SortHead({ head, sort, onSort }: Readonly<{ head: Head & { key: TrendingColumn }; sort: DesktopTrendingProps["sort"]; onSort: (key: TrendingColumn) => void }>) {
  const on = sort?.key === head.key ? sort : null;
  return (
    <span aria-sort={on ? (on.asc ? "ascending" : "descending") : "none"} className={`tr-h${head.cls}`} role="columnheader">
      <SortButton label={head.label} onSort={() => onSort(head.key)} sort={on ? (on.asc ? "asc" : "desc") : null} spoken={head.spoken} />
    </span>
  );
}

function TrendingRow({ row, liquidity, holders, onQuickBuy }: Readonly<{ row: DesktopTrendingRow; liquidity: boolean; holders: boolean; onQuickBuy: QuickBuyPress }>) {
  const { coin, quickBuy } = row;
  const tick = coin.tick ?? 0;
  return (
    <div className={clsx("tr-r", quickBuy && "k-qb")} data-tr={coin.symbol} role="row">
      <span className="tr-c0 num" role="cell"><span>{row.rank}</span></span>
      <span className="tr-c1" role="cell">
        <TileRing form="line" progress={coin.progress ?? (row.blast && coin.kind === "graduated" ? "graduated" : null)} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
        <span className="k-row-main">
          <span className="k-row-title k-name">
            <Link className="tr-a" href={coin.href}>{coin.name}</Link>
            {row.blast ? <BlastTag /> : null}
            {coin.verified ? <VerifiedMark /> : null}
          </span>
          <span className="k-row-sub">{row.sub}</span>
        </span>
      </span>
      <Figure className="tr-px" note="No price for this coin yet" say={row.price?.say} text={row.price?.text} tick={tick} />
      <ChangeCell change={row.c1} className="tr-n" window="this window" />
      <ChangeCell change={row.c2} className="tr-n tr-c2" window="the other window" />
      <span className="tr-sp" role="cell">
        {hasSpark(coin.spark) ? <Sparkline form="table-s" values={coin.spark} /> : null}
        <span className="vh">{row.chartSay}</span>
        {quickBuy ? (
          <QuickBuyDock place="table">
            <QuickBuy amount={quickBuy.amount ?? ""} busy={row.busy ?? false} coin={quickBuy.amount ? quickBuy.coin : undefined}
              disabled={!quickBuy.amount || !quickBuy.enough} form="desktop" label={quickBuyLabel(quickBuy, coin.name)}
              onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
          </QuickBuyDock>
        ) : null}
      </span>
      <Figure className="tr-vol" note="No trades in this window" text={row.volume} tick={tick} />
      <Figure note="No market cap until this coin has a price" text={coin.marketCap} tick={tick} />
      {liquidity ? <span className="tr-n tr-liq" role="cell">{row.liquidity}</span> : null}
      {holders ? <span className="tr-n tr-hold" role="cell">{row.holders}</span> : null}
      <TradesCell tick={tick} trades={row.trades} />
    </div>
  );
}

function TradesCell({ tick, trades }: Readonly<{ tick: number; trades: DesktopTrendingRow["trades"] }>) {
  if (!trades) return <span className="tr-n tr-tx" role="cell"><NoFigure note="No separate trade count in this window" /></span>;
  return <span className="tr-n tr-tx" role="cell">
    <span><span aria-hidden="true"><RollText text={trades.text} tick={tick} /></span><span className="vh">{trades.say}</span></span>
    {trades.buyPct === null ? null : <span aria-hidden="true" className="tr-bs"><i className={styles.buys} data-buys={Math.round(Math.min(Math.max(trades.buyPct, 0), 100))} /></span>}
  </span>;
}

/** The move over one window, or the dash (or "New") with its reason when there is none to show. */
function ChangeCell({ change, className, window }: Readonly<{ change: TrendingChange | null; className: string; window: string }>) {
  return (
    <span className={className} role="cell">
      {change === null ? <NoFigure note={`No move read over ${window} yet`} />
        : change.note ? <NoFigure note={change.note} text={change.text} />
          : <Delta dir={change.dir} label={change.say} text={change.text} />}
    </span>
  );
}

/** A live figure cell: the digits that moved roll; the plain figure is what is spoken. */
function Figure({ text, say, tick, className, note }: Readonly<{ text: string | null | undefined; say?: string; tick: number; className?: string; note: string }>): ReactNode {
  return (
    <span className={clsx("tr-n", className)} role="cell">
      {text ? (
        <>
          <span aria-hidden="true"><RollText text={text} tick={tick} /></span>
          <span className="vh">{say ?? text}</span>
        </>
      ) : <NoFigure note={note} />}
    </span>
  );
}

function BlastTag() {
  return (
    <span aria-label="Blast coin" className="k-tag live tr-bolt" role="img">
      <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z" /></svg>
    </span>
  );
}
