"use client";

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { SortButton } from "../../../kit/SortButton.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting } from "./coin.ts";
import { HolderCount, HolderIcon } from "../HolderCount.tsx";
import { holdersLabel } from "../holder-count-text.ts";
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

export function DesktopTrending({ label, timeframe, other, liquidity, rows, sort, onSort, onQuickBuy }: DesktopTrendingProps) {
  const showLiquidity = liquidity && rows.some((row) => row.liquidity != null);
  const hasBuy = rows.some((row) => row.quickBuy !== null);
  const showHolders = rows.some((row) => row.holders !== null);
  const heads: readonly Head[] = [
    { key: "price", label: "Price", cls: "" },
    { key: "c1", label: timeframe, cls: "", spoken: `${timeframe} change` },
    { key: "c2", label: other, cls: " tr-c2", spoken: `${other} change` },
    { key: null, label: "Chart 24h", cls: " tr-sp" },
    { key: "vol", label: `Volume ${timeframe}`, cls: " tr-vol" },
    { key: "mc", label: "Market cap", cls: "" },
    ...(showLiquidity ? [{ key: "liq", label: "Liquidity", cls: " tr-liq" } as const] : []),
    ...(showHolders ? [{ key: "hold", label: "Holders", cls: " tr-hold" } as const] : []),
    { key: "tx", label: "Trades", cls: " tr-tx" },
  ];
  return (
    // react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Responsive grid rows and cells keep explicit table semantics when tracks disappear.
    <div aria-label={label} className={clsx("tr-tbl", !showLiquidity && styles.noLiq, !showHolders && styles.noHold, hasBuy && styles.withBuy)} role="table">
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
  const { coin } = row;
  const tick = coin.tick ?? 0;
  return (
    <div className="tr-r" data-tr={coin.symbol} role="row">
      <span className="tr-c0 num" role="cell"><span>{row.rank}</span></span>
      <TrendingCoinCell row={row} onQuickBuy={onQuickBuy} />
      <Figure className="tr-px" note="No price for this coin yet" say={row.price?.say} text={row.price?.text} tick={tick} />
      <ChangeCell change={row.c1} className="tr-n" window="this window" />
      <ChangeCell change={row.c2} className="tr-n tr-c2" window="the other window" />
      <span className="tr-sp" role="cell">
        {hasSpark(coin.spark) ? <Sparkline form="table-s" values={coin.spark} /> : null}
        <span className="vh">{row.chartSay}</span>
      </span>
      <Figure className="tr-vol" note="No trades in this window" text={row.volume} tick={tick} />
      <Figure note="No market cap until this coin has a price" text={coin.marketCap} tick={tick} />
      {liquidity ? <span className="tr-n tr-liq" role="cell">{row.liquidity}</span> : null}
      {holders ? <HoldersCell count={coin.holders} text={row.holders} /> : null}
      <TradesCell tick={tick} trades={row.trades} />
    </div>
  );
}

function TrendingCoinCell({ row, onQuickBuy }: Readonly<{ row: DesktopTrendingRow; onQuickBuy: QuickBuyPress }>) {
  const { coin, quickBuy } = row;
  return (
    <span className="tr-c1" role="cell">
      <TileRing form="line" progress={coin.progress ?? (row.blast && coin.kind === "graduated" ? "graduated" : null)} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
      <span className="k-row-main">
        <span className={`k-row-title k-name ${styles.coinTitle}`}>
          <Link className="tr-a" href={coin.href}>{coin.name}</Link>
          {row.blast ? <BlastTag /> : null}
          {coin.verified ? <VerifiedMark /> : null}
          {quickBuy ? (
            <span className={clsx(styles.buyDock, (quickBuy.amount?.length ?? 0) > 8 && styles.longPreset)}>
              <QuickBuy amount={quickBuy.amount ?? ""} coin={quickBuy.coin} busy={row.busy ?? false} disabled={!quickBuy.amount || !quickBuy.enough} form="desktop"
                label={quickBuyLabel(quickBuy, coin.name)} onClick={() => onQuickBuy(coin, false)} />
            </span>
          ) : null}
        </span>
        <span className={`k-row-sub ${styles.coinSub}`}>
          <span className={styles.identity}>{row.sub}</span>
          <span className={styles.inlineHolders}><HolderCount count={coin.holders} /></span>
        </span>
      </span>
    </span>
  );
}

function HoldersCell({ count, text }: Readonly<{ count?: number | null; text: string | null }>) {
  const label = count == null ? undefined : holdersLabel(count);
  return (
    <span aria-label={label} className={`tr-n tr-hold ${styles.holdersCell}`} role="cell" title={label}>
      {text === null ? null : <><HolderIcon />{text}</>}
    </span>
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
