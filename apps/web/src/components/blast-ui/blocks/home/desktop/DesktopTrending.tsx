"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

import { Delta } from "../../../kit/Delta.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { SortButton } from "../../../kit/SortButton.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark, type SparkTrend } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { trendingShape, type TrendingWait } from "./trending-shape.ts";
import { useRankHold } from "../use-rank-hold.ts";
import { RecentVolume } from "../CoinActivity.tsx";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { popView, quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { HolderChange, HolderCount, HolderIcon } from "../HolderCount.tsx";
import { holdersLabel, type RecentHolderChange } from "../holder-count-text.ts";
import styles from "./DesktopTrending.module.css";

/** A column the table sorts by. */
export type TrendingColumn = "price" | "c1" | "c2" | "vol" | "mc" | "liq" | "hold" | "tx";

/** A change cell: what it shows ("+4.2%", "–" for a coin younger than the window) and says. */
/** A move over one window. `note` is set only when there is no move to show, and says why. */
export type TrendingChange = Readonly<{ text: string; dir: "up" | "down" | "flat"; say: string; note?: string }>;

export type DesktopTrendingRow = Readonly<{
  coin: DesktopCoin;
  rank: number;
  pop?: TradePop | null;
  /** Under the name: the ticker, and the age for a Blast coin ("PEPE · 2h"). */
  sub: string;
  /** Blast's own coin: the bolt tag after the name. */
  blast: boolean;
  /** The price as shown ("$0.0₄12"); the spoken price beside it. */
  price: Readonly<{ text: string; say: string }> | null;
  /** The change over the picked timeframe, and over the other one. */
  c1: TrendingChange | null;
  c2: TrendingChange | null;
  /** What the chart column says, e.g. "Price over 24 hours". A 1h or 24h move is spoken by the change cells, never here. */
  chartSay: string;
  /** The line's colour: the change over the period the line covers, else its own shape. */
  chartTrend?: SparkTrend | "flat";
  volume: string | null;
  volumeLabel?: string;
  liquidity?: string | null;
  holders: string | null;
  /** Trades in the window, with the buy share (0 to 100) for the bar. */
  trades: Readonly<{ text: string; buyPct: number | null; say: string }> | null;
  /** The bolt's amount; null leaves it out (the pay coin's own row). */
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  busy?: boolean;
  detailsPending?: boolean;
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
  motionVersion?: number;
  sort: Readonly<{ key: TrendingColumn; asc: boolean }> | null;
  /** The headers that sort; the rest are plain labels. Every figure header sorts when left out. */
  sortable?: ReadonlySet<TrendingColumn>;
  /**
   * A new order is on its way (a new sort or timeframe): the header stays as it was, with the new
   * sort on it, over skeleton rows as many as the table just showed, so nothing on the page moves.
   */
  wait?: TrendingWait;
  /** Hears the row body's height as it changes, for the next wait to hold. */
  onBodyHeight?: (px: number) => void;
  onSort: (key: TrendingColumn) => void;
  onQuickBuy: QuickBuyPress;
}>;

type Head = Readonly<{ key: TrendingColumn | null; label: string; cls: string; spoken?: string }>;


export function DesktopTrending({ label, timeframe, other, liquidity, rows, motionVersion = 0, sort, sortable, wait, onBodyHeight, onSort, onQuickBuy }: DesktopTrendingProps) {
  const { rows: shown, inactive, controls, paused } = useRankHold(rows, (row) => row.coin.key);
  const shape = wait ?? trendingShape(shown, liquidity);
  const tableRef = useRef<HTMLDivElement>(null);
  const skeletonRef = useRef<HTMLDivElement>(null);
  const waiting = wait !== undefined;
  const group = `${timeframe}:${motionVersion}`;
  // The body reports its height whenever it changes (new rows, a breakpoint, a font), so a wait
  // can stand at exactly that height even after this table was unmounted in between.
  useEffect(() => {
    const body = tableRef.current?.querySelector<HTMLElement>("[role=rowgroup]");
    if (waiting || !body || !onBodyHeight || typeof ResizeObserver === "undefined") return;
    // A removed or hidden body reads 0; that is not a height a wait should hold.
    const observer = new ResizeObserver(() => {
      if (body.offsetHeight > 0) onBodyHeight(body.offsetHeight);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [waiting, group, onBodyHeight]);
  // While a new sort loads, the skeleton holds the body's last height, so a touch desktop's taller
  // quick-buy rows do not collapse to skeleton height and pull the page up. Set through the CSSOM:
  // the CSP drops a server-rendered style attribute.
  const holdHeight = wait?.height ?? 0;
  useLayoutEffect(() => {
    const skeleton = skeletonRef.current;
    if (skeleton) skeleton.style.minBlockSize = holdHeight > 0 ? `${holdHeight}px` : "";
  }, [waiting, holdHeight]);
  const { liquidity: showLiquidity, holders: showHolders, buy: hasBuy } = shape;
  const heads: readonly Head[] = [
    { key: "price", label: "Price", cls: "" },
    { key: "c1", label: timeframe, cls: "", spoken: `${timeframe} change` },
    { key: "c2", label: other, cls: " tr-c2", spoken: `${other} change` },
    { key: null, label: "Chart", cls: " tr-sp" },
    { key: "vol", label: `Volume ${timeframe}`, cls: " tr-vol" },
    { key: "mc", label: "Market cap", cls: "" },
    ...(showLiquidity ? [{ key: "liq", label: "Liquidity", cls: " tr-liq" } as const] : []),
    ...(showHolders ? [{ key: "hold", label: "Holders", cls: " tr-hold" } as const] : []),
    { key: "tx", label: "Trades", cls: " tr-tx" },
  ];
  return <>
    {/* react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Responsive grid rows and cells keep explicit table semantics when tracks disappear. */}
    <div aria-label={label} className={clsx("tr-tbl", !showLiquidity && styles.noLiq, !showHolders && styles.noHold, hasBuy && styles.withBuy)} aria-busy={waiting || undefined} ref={tableRef} role="table">
      <div className="tr-hd" role="row">
        <span className="tr-h0" role="columnheader">#</span>
        <span role="columnheader">Coin</span>
        {heads.map((head) => head.key === null || (sortable && !sortable.has(head.key))
          ? <span className={`tr-h${head.cls}`} key={head.label} role="columnheader">{head.label}</span>
          : <SortHead head={head as Head & { key: TrendingColumn }} key={head.key} onSort={onSort} sort={sort} />)}
      </div>
      {wait ? <div aria-hidden="true" ref={skeletonRef}><SkeletonRows count={wait.rows} label={`Loading ${label}`} /></div>
        : <RankMotion group={group} order={JSON.stringify(shown.map((row) => row.coin.key))} paused={paused} role="rowgroup" {...controls}>
        {shown.map((row, index) => {
          const missing = inactive.has(row.coin.key);
          return <div data-list-row={row.coin.key} inert={missing} key={row.coin.key} role="presentation">
            <TrendingRow timeframe={timeframe} other={other} holders={showHolders} liquidity={showLiquidity} onQuickBuy={missing ? () => {} : onQuickBuy}
              rank={paused ? (rows[0]?.rank ?? 1) + index : row.rank} row={row} />
          </div>;
        })}
      </RankMotion>}
    </div>
    {/* The skeleton is hidden from assistive tech; this one line says a new order is on its way. */}
    <span className="sr-only" role="status">{waiting ? `Loading ${label}` : ""}</span>
  </>;
}

function SortHead({ head, sort, onSort }: Readonly<{ head: Head & { key: TrendingColumn }; sort: DesktopTrendingProps["sort"]; onSort: (key: TrendingColumn) => void }>) {
  const on = sort?.key === head.key ? sort : null;
  return (
    <span aria-sort={on ? (on.asc ? "ascending" : "descending") : "none"} className={`tr-h${head.cls}`} role="columnheader">
      <SortButton label={head.label} onSort={() => onSort(head.key)} sort={on ? (on.asc ? "asc" : "desc") : null} spoken={head.spoken} />
    </span>
  );
}

function TrendingRow({ row, rank, liquidity, holders, onQuickBuy, timeframe, other }: Readonly<{ row: DesktopTrendingRow; rank: number; liquidity: boolean; holders: boolean; onQuickBuy: QuickBuyPress; timeframe: string; other: string }>) {
  const { coin } = row;
  return (
    <div className="tr-r" data-tr={coin.symbol} role="row">
      <span className="tr-c0 num" role="cell"><span>{rank}</span></span>
      <TrendingCoinCell row={row} onQuickBuy={onQuickBuy} />
      <Figure note={row.detailsPending ? "Price unavailable" : "No price for this coin yet"} say={row.price?.say} text={row.price?.text} />
      <ChangeCell change={row.c1} className="tr-n" window={timeframe} other={row.c2?.note ? undefined : row.c2?.say} />
      <ChangeCell change={row.c2} className="tr-n tr-c2" window={other} />
      <span className="tr-sp" role="cell">
        {hasSpark(coin.spark) ? <Sparkline form="table-s" trend={row.chartTrend} values={coin.spark} /> : null}
        {hasSpark(coin.spark) ? <span className="vh">{row.chartSay}</span> : null}
      </span>
      <Figure key={`volume-${timeframe}`} className="tr-vol" say={row.volumeLabel} text={row.volume}>
        {coin.activity?.recentVolume ? <RecentVolume volume={coin.activity.recentVolume} /> : null}
      </Figure>
      <Figure className="tr-cap" note={row.detailsPending ? "Market cap unavailable" : "No market cap until this coin has a price"} text={coin.marketCap} />
      {liquidity ? <span aria-label={coin.activity?.liquidity?.label} className="tr-n tr-liq" role="cell" title={coin.activity?.liquidity?.label}>
        {row.liquidity ? <LiveRollText text={row.liquidity} /> : null}
      </span> : null}
      {holders ? <HoldersCell change={coin.holderChange} count={coin.holders} text={row.holders} /> : null}
      <TradesCell key={`trades-${timeframe}`} trades={row.trades} />
    </div>
  );
}

function TrendingCoinCell({ row, onQuickBuy }: Readonly<{ row: DesktopTrendingRow; onQuickBuy: QuickBuyPress }>) {
  const { coin, pop } = row;
  const bubble = pop ? popView(pop) : null;
  return (
    <span className="tr-c1" role="cell">
      <TileRing form="line" progress={coin.progress ?? (row.blast && coin.kind === "graduated" ? "graduated" : null)} src={coin.logo} symbol={coin.symbol} toneKey={coin.key} />
      <span className="k-row-main">
        <span className={`k-row-title k-name ${styles.coinTitle}`}>
          <Link className="tr-a" href={coin.href}>{coin.name}</Link>
          {row.blast ? <BlastTag /> : null}
          {coin.verified ? <VerifiedMark /> : null}
          <TrendingQuickBuy onQuickBuy={onQuickBuy} row={row} />
        </span>
        <span className={`k-row-sub ${styles.coinSub}`}>
          <span className={styles.identity}>{row.sub}</span>
          <span className={styles.inlineHolders}><HolderCount change={coin.holderChange} count={coin.holders} /></span>
        </span>
        <CompactTrendingActivity row={row} />
        {coin.activity?.recentVolume ? <span className={styles.inlineRecentVolume}><RecentVolume volume={coin.activity.recentVolume} /></span> : null}
      </span>
      {pop && bubble ? <span aria-hidden="true" className={`hm-pop ${styles.pop}`} data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</span> : null}
    </span>
  );
}

function TrendingQuickBuy({ row, onQuickBuy }: Readonly<{ row: DesktopTrendingRow; onQuickBuy: QuickBuyPress }>) {
  const { coin, quickBuy, quickSell } = row;
  if (!quickBuy) return null;
  return (
    <span className={clsx(styles.buyDock, styles.paired, (quickBuy.amount?.length ?? 0) > 8 && styles.longPreset)} data-sell={quickSell ? "" : undefined}>
      <QuickBuy amount={quickBuy.amount ?? ""} coin={quickBuy.coin} busy={row.busy ?? false} disabled={!quickBuy.amount || !quickBuy.enough} form="desktop"
        label={quickBuyLabel(quickBuy, coin.name)} onClick={() => onQuickBuy(coin, false)} signs={quickBuy.signs} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </span>
  );
}

function CompactTrendingActivity({ row }: Readonly<{ row: DesktopTrendingRow }>) {
  if (!row.detailsPending || (!row.volume && !row.trades)) return null;
  return <span className={`k-row-sub ${styles.compactActivity}`}>
    {row.volume ? <span className={styles.compactVolume} title={row.volumeLabel}>
      <span aria-hidden={row.volumeLabel ? "true" : undefined}>Vol {row.coin.activity?.volume.window} <LiveRollText text={row.volume} /></span>
      {row.volumeLabel ? <span className="vh">{row.volumeLabel}</span> : null}
    </span> : null}
    {row.trades ? <span className={styles.compactTrades} title={row.trades.say}><LiveRollText text={row.trades.text} /></span> : null}
  </span>;
}

function HoldersCell({ change, count, text }: Readonly<{ change?: RecentHolderChange; count?: number | null; text: string | null }>) {
  const label = count == null ? undefined : holdersLabel(count);
  return (
    <span className={`tr-n tr-hold ${styles.holdersCell}`} role="cell" title={label}>
      {text === null ? null : <>
        <span className={styles.holderTotal}>
          <HolderIcon />
          <span aria-hidden={label ? "true" : undefined}><LiveRollText text={text} /></span>
          {label ? <span className="vh">{label}</span> : null}
        </span>
        <HolderChange change={change} />
      </>}
    </span>
  );
}

function TradesCell({ trades }: Readonly<{ trades: DesktopTrendingRow["trades"] }>) {
  // Show nothing for nothing: a missing count leaves the cell empty, never a dash.
  if (!trades) return <span className="tr-n tr-tx" role="cell" />;
  return <span className="tr-n tr-tx" role="cell">
    <span title={trades.say}><span aria-hidden="true"><LiveRollText text={trades.text} /></span><span className="vh">{trades.say}</span></span>
    {trades.buyPct === null ? null : <span aria-hidden="true" className="tr-bs"><i className={styles.buys} data-buys={Math.round(Math.min(Math.max(trades.buyPct, 0), 100))} /></span>}
  </span>;
}

/**
 * The move over one window, or an empty cell (or "New") with its spoken reason when there is none to show: Home draws no dash. Change is a required
 * comparison figure (design system, "Missing optional metrics"), so it keeps its place and explains a missing reading.
 * `other`: the other window's move, spoken after it only while its own column is hidden (kit.css hides `.tr-c2` at 840px).
 */
function ChangeCell({ change, className, window, other }: Readonly<{ change: TrendingChange | null; className: string; window: string; other?: string }>) {
  return (
    <span className={className} role="cell">
      {change === null ? <NoFigure note={`No ${window} move read yet`} text="" />
        : change.note ? <NoFigure note={change.note} text={change.text} />
          : <Delta dir={change.dir} label={change.say} text={change.text} />}
      {other ? <span className={clsx("vh", styles.otherMove)}>{`, ${other}`}</span> : null}
    </span>
  );
}

/**
 * A live figure cell: the digits that moved roll; the plain figure is what is spoken. A required figure passes `note`
 * and shows the explained dash when missing; an optional one leaves its cell empty.
 */
function Figure({ text, say, className, note, children }: Readonly<{ text: string | null | undefined; say?: string; className?: string; note?: string; children?: ReactNode }>): ReactNode {
  return (
    <span className={clsx("tr-n", className)} role="cell">
      {text ? (
        <>
          <span aria-hidden="true" title={say}><LiveRollText text={text} /></span>
          <span className="vh">{say ?? text}</span>
        </>
      ) : note ? <NoFigure note={note} /> : null}
      {children}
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
