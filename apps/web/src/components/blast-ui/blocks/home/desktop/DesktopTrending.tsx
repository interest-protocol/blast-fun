"use client";

import { PaidMark, useTrendingPosition } from "../PaidMark.tsx";

import { TradeRise } from "../TradeRise.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { createContext, memo, use, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

import type { Move } from "../../../kit/Delta.tsx";
import { LiveDelta, LiveRollText } from "../../../kit/LiveRollText.tsx";
import { FigurePlaceholder, NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { SortButton } from "../../../kit/SortButton.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark, type SparkTrend } from "../../../kit/sparkline-data.ts";
import { BlastTag, CautionMark, VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { launchStage } from "../RowProgress.tsx";
import { RowFollow } from "../RowFollow.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { trendingShape, type TrendingWait } from "./trending-shape.ts";
import { HeldNews } from "../HeldNews.tsx";
import { useRankHold, type RankRead } from "../use-rank-hold.ts";
import { sameCoin, writtenCoin } from "../same-coin.ts";
import { FirstBuyCue, RecentVolume } from "../CoinActivity.tsx";
import { CreatorLine, CreatorPlaceholder } from "../CoinCreatorLine.tsx";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { BuyModeFace, BuyModeWords } from "./BuyMode.tsx";
import { buyModeSlots } from "./buy-mode-slots.ts";
import type { BuyModeCoin } from "./buy-mode.ts";
import { missingMarketCap, showsGain, tradeDescription, quickBuyLabel, quickBuyTip, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { HolderChange, HolderCount, HolderIcon } from "../HolderCount.tsx";
import { holdersLabel, type RecentHolderChange } from "../holder-count-text.ts";
import { TABLE_COLUMNS, type TableColumn } from "./table-columns.ts";
import { STAT_WORD, type CardStatKey, type CoinStat } from "../coin-stats.ts";
import styles from "./DesktopTrending.module.css";
import standout from "../Standout.module.css";

/**
 * The List's trader-stat columns after Trades (which is TX): the card's four, Net, Top 10 and Dev.
 * The List carries only the card's four by decision (proposal PR 5): all eight stats do not fit
 * beside the table's own columns at 1280 px. The columns are always there at desktop list widths,
 * blank where a coin has none, so the headers never come and go with the data.
 */
const LIST_STATS = ["net", "top10", "dev"] as const satisfies readonly Exclude<CardStatKey, "tx">[];
type ListStat = (typeof LIST_STATS)[number];

/** A column the table sorts by. */
export type TrendingColumn = "price" | "c1" | "c2" | "vol" | "mc" | "liq" | "hold" | "tx" | ListStat;

const LIST_STAT_SPOKEN: Readonly<Record<ListStat, string>> = { net: "Net buy", top10: "Top 10 holders' share", dev: "Dev share" };

/** Top 10 keeps its column in a narrow list, where Net and Dev step aside. */
const statColumn = (name: ListStat) => clsx("tr-st", name !== "top10" && styles.sideStat, name !== "net" && styles.shareStat);

/** A move over one window. `note` is set only when there is no move to show, and says why. */
/** Its `period` is drawn under the move: the column has no room beside it. */
export type TrendingChange = Move & Readonly<{ say: string; note?: string }>;

export type DesktopTrendingRow = Readonly<{
  watch?: Readonly<{ key: string; ref: (node: HTMLElement | null) => (() => void) | undefined }>;
  coin: DesktopCoin;
  /** Its place in the list. A row that left the list has none. */
  rank?: number;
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
  /** Buy mode is on: the whole row trades. */
  buyMode?: BuyModeCoin;
  busy?: boolean;
  detailsPending?: boolean;
}>;

export type DesktopTrendingProps = Readonly<{
  /** The table's name: "Trending coins, 1 hour". */
  label: string;
  /** The picked timeframe ("1h") and the second change column's ("24h"). */
  timeframe: string;
  other: string;
  /** False leaves the Liquidity column out. */
  liquidity: boolean;
  /** The reader's own columns, in their order; left out, Blast's, which step aside one by one with the width. */
  columns?: readonly TableColumn[];
  /** The viewer's positions: what theirs is worth takes the market cap's column, and their gain the first change's. */
  held?: "worth" | "worth and gain";
  /** Home's side panel is open: on a window with room for it, Top 10 and Dev step aside. */
  sided?: boolean;
  rows: readonly DesktopTrendingRow[];
  motionVersion?: number;
  rankGroup?: string;
  read?: RankRead;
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

type Head = Readonly<{ column: TableColumn; key: TrendingColumn | null; label: string; cls: string; spoken?: string }>;

function tableClass({ own, liquidity, sort, sided, hasBuy }: Readonly<{ own: boolean; liquidity: boolean; sort: TrendingColumn | undefined; sided: boolean; hasBuy: boolean }>) {
  const sorts = (...keys: readonly TrendingColumn[]) => sort !== undefined && keys.includes(sort);
  return clsx("tr-tbl", styles.withStats, own ? styles.own : styles.auto, !liquidity && styles.noLiq, sorts("price") && styles.byPrice, sorts("net", "dev") && styles.bySideStat,
    sided && !sorts("top10", "dev") && styles.sided, hasBuy && styles.withBuy);
}

export function DesktopTrending({ label, timeframe, other, liquidity, columns: picked, held, sided = false, rows, rankGroup, read, motionVersion = 0, sort, sortable, wait, onBodyHeight, onSort, onQuickBuy }: DesktopTrendingProps) {
  const group = `${timeframe}:${motionVersion}`;
  const { rows: shown, inactive, controls, anchor, news } = useRankHold(rows, (row) => row.coin.key, rankGroup ?? group, { read });
  const waiting = wait !== undefined;
  const { tableRef, skeletonRef } = useBodyHeight(waiting, group, wait?.height ?? 0, onBodyHeight);
  // Liquidity and Holders keep their columns whatever the rows hold, so a column never pops in
  // when the first figure arrives.
  const hasBuy = (wait ?? trendingShape(shown, liquidity)).buy;
  const mine = new Set(picked);
  const own = picked && held ? [...HELD_COLUMNS[held].filter((column) => !mine.has(column)), ...picked] : picked;
  const columns = own ?? (liquidity ? TABLE_COLUMNS : TABLE_COLUMNS_DRY);
  const heads = trendingHeads(timeframe, other, columns, held);
  // A sort on a column this table does not draw (one the data left out) shows no arrow.
  const shownSort = sort && heads.some((head) => head.key === sort.key) ? sort : null;
  return <>
    {/* react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Responsive grid rows and cells keep explicit table semantics when tracks disappear. */}
    <div aria-label={label} className={tableClass({ own: own !== undefined, liquidity, sort: shownSort?.key, sided, hasBuy })} aria-busy={waiting || undefined} ref={tableRef} role="table">
      <TrendingHeader heads={heads} sort={shownSort} sortable={sortable} onSort={onSort} />
      {wait ? <div aria-hidden="true" ref={skeletonRef}><SkeletonRows count={wait.rows} label={`Loading ${label}`} /></div>
        : <><HeldNews news={news} /><RankMotion anchor={anchor} group={group} order={JSON.stringify(shown.map((row) => row.coin.key))} role="rowgroup" {...controls}>
        {shown.map(({ buyMode, ...row }) => {
          const missing = inactive.has(row.coin.key);
          return <div data-list-row={row.coin.key} data-stat={row.watch?.key} ref={missing ? undefined : row.watch?.ref} inert={missing} key={row.coin.key} role="presentation">
            <RowBuyMode value={buyMode}>
              <TrendingRow columns={columns} timeframe={timeframe} other={other} onQuickBuy={missing ? nothing : onQuickBuy}
                row={{ ...row, rank: missing ? undefined : row.rank, buyMode: buyMode !== undefined }} />
            </RowBuyMode>
          </div>;
        })}
      </RankMotion></>}
    </div>
    {/* The skeleton is hidden from assistive tech; this one line says a new order is on its way. */}
    <span className="sr-only" role="status">{waiting ? `Loading ${label}` : ""}</span>
  </>;
}

/** The span most lines cover: 6h draws its own line, the other timeframes stand on the day's (`coinSpark`). A row whose line differs names its span. */
function trendPeriod(timeframe: string): string {
  return timeframe === "6h" ? "6h" : "24h";
}

/** Blast's columns without Liquidity, where no read carries it. */
const TABLE_COLUMNS_DRY = TABLE_COLUMNS.filter((column) => column !== "liq");

/** Positions always show these, also to a reader who took them out of their table. */
const HELD_COLUMNS: Readonly<Record<NonNullable<DesktopTrendingProps["held"]>, readonly TableColumn[]>> = { worth: ["mc"], "worth and gain": ["mc", "c1"] };

/** The table's figure headers, in column order. */
function trendingHeads(timeframe: string, other: string, columns: readonly TableColumn[], held: DesktopTrendingProps["held"]): readonly Head[] {
  const stat = (key: ListStat) => ({ key, label: STAT_WORD[key], cls: statColumn(key), spoken: LIST_STAT_SPOKEN[key] });
  const heads: Readonly<Record<TableColumn, Omit<Head, "column">>> = {
    trend: { key: null, label: `Trend ${trendPeriod(timeframe)}`, cls: "tr-sp" },
    mc: { key: "mc", label: held ? "Worth" : "Market cap", cls: "" },
    // Its sort is Movers, the coins' own moves.
    c1: held === "worth and gain" ? { key: null, label: "Gain", cls: "" } : { key: "c1", label: timeframe, cls: "", spoken: `${timeframe} change` },
    c2: { key: "c2", label: other, cls: "tr-c2", spoken: `${other} change` },
    vol: { key: "vol", label: `Vol ${timeframe}`, cls: "tr-vol", spoken: `volume ${timeframe}` },
    hold: { key: "hold", label: "Holders", cls: "tr-hold" },
    price: { key: "price", label: "Price", cls: "tr-pr" },
    liq: { key: "liq", label: "Liquidity", cls: "tr-liq" },
    tx: { key: "tx", label: "Trades", cls: "tr-tx" },
    net: stat("net"), top10: stat("top10"), dev: stat("dev"),
  };
  return columns.map((column) => ({ column, ...heads[column] }));
}

/**
 * The row body reports its height whenever it changes (new rows, a breakpoint, a font), so a wait
 * can stand at exactly that height even after this table was unmounted in between. While a new sort
 * loads, the skeleton holds that height, so a touch desktop's taller quick-buy rows do not collapse to
 * skeleton height and pull the page up. Set through the CSSOM: the CSP drops a server-rendered style attribute.
 */
function useBodyHeight(waiting: boolean, group: string, holdHeight: number, onBodyHeight: ((px: number) => void) | undefined) {
  const tableRef = useRef<HTMLDivElement>(null);
  const skeletonRef = useRef<HTMLDivElement>(null);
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
  useLayoutEffect(() => {
    const skeleton = skeletonRef.current;
    if (skeleton) skeleton.style.minBlockSize = holdHeight > 0 ? `${holdHeight}px` : "";
  }, [waiting, holdHeight]);
  return { tableRef, skeletonRef };
}

function TrendingHeader({ heads, sort, sortable, onSort }: Readonly<{
  heads: readonly Head[]; sort: DesktopTrendingProps["sort"]; sortable: DesktopTrendingProps["sortable"]; onSort: (key: TrendingColumn) => void;
}>) {
  const sorts = (key: TrendingColumn | null): key is TrendingColumn => key !== null && (!sortable || sortable.has(key));
  return (
    <div className="tr-hd" role="row">
      <span aria-label="Rank" className="tr-h0" role="columnheader">#</span>
      <span className={styles.coinHead} role="columnheader">
        Coin
        {/* Where Holders ride the byline (a 740-960 px list), their sort rides the Coin header. */}
        {sorts("hold") ? <span className={styles.bylineSort}>
          <SortButton label="Holders" onSort={() => onSort("hold")} sort={sort?.key === "hold" ? (sort.asc ? "asc" : "desc") : null} />
        </span> : null}
      </span>
      {heads.map((head) => sorts(head.key)
        ? <SortHead head={head as Head & { key: TrendingColumn }} key={head.column} onSort={onSort} sort={sort} />
        : <span className={clsx("tr-h", head.cls)} data-column={head.column} key={head.column} role="columnheader">{head.label}</span>)}
    </div>
  );
}

function SortHead({ head, sort, onSort }: Readonly<{ head: Head & { key: TrendingColumn }; sort: DesktopTrendingProps["sort"]; onSort: (key: TrendingColumn) => void }>) {
  const on = sort?.key === head.key ? sort : null;
  return (
    <span aria-sort={on ? (on.asc ? "ascending" : "descending") : "none"} className={clsx("tr-h", head.cls)} data-column={head.column} role="columnheader">
      <SortButton label={head.label} onSort={() => onSort(head.key)} sort={on ? (on.asc ? "asc" : "desc") : null} spoken={head.spoken} />
    </span>
  );
}

/** A row as it is drawn: of Buy mode only whether it is on. What a press trades then is new on every update, and `RowBuyMode` brings it past the row. */
type RowData = Omit<DesktopTrendingRow, "buyMode"> & Readonly<{ buyMode: boolean }>;

/** Why a row has no market cap. A coin with only a price here shows it in its Price column, or its byline (`narrowPrice`). */
function capNote({ coin, detailsPending }: RowData): string {
  if (detailsPending) return "Market cap unavailable";
  if (coin.held || coin.soloPrice === null) return missingMarketCap(coin).note;
  if (coin.soloPrice) return "No market cap for this coin here";
  return coin.priceUsd ? "Market cap unavailable" : "No market cap until this coin has a price";
}

function priceNote({ coin, detailsPending }: RowData): string {
  if (detailsPending) return "Price unavailable";
  return coin.soloPrice === null ? missingMarketCap(coin).note : "No price for this coin yet";
}

/** A held place whose coin left: its ⚡ stays and does nothing. */
const nothing = () => {};

const RowBuyMode = createContext<BuyModeCoin | undefined>(undefined);

function RowBuyModeFace() {
  return <BuyModeFace coin={use(RowBuyMode)} />;
}

function RowBuyModeWords() {
  return <BuyModeWords coin={use(RowBuyMode)} />;
}

type CellProps = Readonly<{ row: RowData; onQuickBuy: QuickBuyPress; timeframe: string; other: string }>;

function CapCell({ row }: Readonly<{ row: RowData }>) {
  const { coin } = row;
  return <Figure className="tr-cap" notable={coin.standout?.marketCap} note={capNote(row)} pending={row.detailsPending}
    say={coin.presale ? `${coin.presale.raised} raised of ${coin.presale.target}` : undefined} text={coin.presale?.raised ?? (coin.held ? coin.held.worth : coin.marketCap)}
    pop={row.pop} mark={coin.thinCap ? <CautionMark href={coin.href} say={coin.thinCap} /> : null}>
    {/* A launch keeps the line while its progress is still on the way, so the cap never moves when it lands. */}
    {row.blast ? <span className={styles.stage}>{launchStage(coin, true)}</span> : null}
  </Figure>;
}

/** A row's figure in one column. */
function FigureCell({ column, row, onQuickBuy, timeframe, other }: CellProps & Readonly<{ column: TableColumn }>) {
  const pending = row.detailsPending ?? false;
  const { coin } = row;
  const notable = coin.standout;
  switch (column) {
    case "trend": return <SparkCell row={row} usual={trendPeriod(timeframe)} />;
    case "mc": return <CapCell row={row} />;
    case "c1": return <ChangeCell change={row.c1} className={clsx("tr-n", styles.leadChange)} pending={pending} notable={notable?.change} window={showsGain(coin) ? "own" : timeframe} other={row.c2?.note ? undefined : row.c2?.say} />;
    case "c2": return <ChangeCell change={row.c2} className="tr-n tr-c2" pending={pending} window={other} />;
    case "vol": return <VolumeCell onQuickBuy={onQuickBuy} notable={notable?.volume} row={row} timeframe={timeframe} />;
    case "hold": return <HoldersCell change={coin.holderChange} count={coin.holders} notable={notable?.holders} pending={pending} text={row.holders} />;
    case "price": return <Figure className="tr-pr" note={priceNote(row)} pending={row.detailsPending} say={row.price?.say} text={row.price?.text} />;
    case "liq": return <LiquidityCell pending={pending} notable={notable?.liquidity} row={row} />;
    case "tx": return <TradesCell key={`trades-${timeframe}`} pending={pending} trades={row.trades} />;
    default: return <StatCell name={column} pending={row.detailsPending} stat={coin.stats?.[column]} />;
  }
}

const TrendingRow = memo(function TrendingRow({ columns, row, onQuickBuy, timeframe, other }: CellProps & Readonly<{ columns: readonly TableColumn[] }>) {
  const { coin } = row;
  const { paid, rank } = useTrendingPosition(coin.key, row.rank);
  return (
    <div className="tr-r" data-tr={coin.symbol} role="row">
      <span className={clsx("tr-c0 num", styles.place)} role="cell"><RowFollow className={styles.follow} coin={coin} />{rank}</span>
      <TrendingCoinCell boosted={paid} columns={columns} row={row} onQuickBuy={onQuickBuy} />
      {columns.map((column) => <FigureCell column={column} key={column} onQuickBuy={onQuickBuy} other={other} row={row} timeframe={timeframe} />)}
      <RowBuyModeFace />
    </div>
  );
}, ({ row: before, ...table }, { row: after, ...next }) =>
  sameCoin({ ...before, coin: writtenCoin(before.coin) }, { ...after, coin: writtenCoin(after.coin) }) && sameCoin(table, next));

function SparkCell({ row, usual }: Readonly<{ row: RowData; usual: string }>) {
  const { spark, sparkPeriod, sparkSpan = sparkPeriod } = row.coin;
  return (
    <span className="tr-sp" role="cell">
      {hasSpark(spark) ? <>{sparkSpan && sparkSpan !== usual ? <span aria-hidden="true" className={styles.period}>{sparkSpan}</span> : null}
        <Sparkline series={row.coin.sparkSeries} form="table" trend={row.chartTrend} values={spark} /><span className="vh">{row.chartSay}</span></> : null}
    </span>
  );
}

/** A coin's first buy takes the volume cell as a buy cue; otherwise it shows the timeframe's volume. */
function VolumeCell({ row, notable, onQuickBuy, timeframe }: Readonly<{ row: RowData; notable: boolean | undefined; onQuickBuy: QuickBuyPress; timeframe: string }>) {
  const { activity } = row.coin;
  if (activity?.firstBuy) return <span className="tr-n tr-vol" role="cell"><FirstBuyCue press={firstBuyPress(row, onQuickBuy)} /></span>;
  return (
    <Figure key={`volume-${timeframe}`} className="tr-vol" notable={notable} note={missingReason(row.volume, row.volumeLabel)} pending={row.detailsPending} say={row.volumeLabel} text={row.volume}>
      {activity?.recentVolume ? <RecentVolume volume={activity.recentVolume} /> : null}
    </Figure>
  );
}

function LiquidityCell({ row, notable, pending }: Readonly<{ row: RowData; notable: boolean | undefined; pending: boolean }>) {
  // The pool's value, or a bonding coin's curve: the label says which.
  const stat = row.coin.stats?.liq;
  const label = stat?.say;
  const placeholder = pending ? <FigurePlaceholder /> : null;
  return (
    <span aria-label={label} className={clsx("tr-n tr-liq", styles.stat, notable && standout.emphasis)} data-old={stat?.old || undefined} role="cell" title={label}>
      {row.liquidity ? <LiveRollText text={row.liquidity} /> : placeholder}
    </span>
  );
}

function TrendingCoinCell({ row, boosted, columns, onQuickBuy }: Readonly<{ row: RowData; columns: readonly TableColumn[]; boosted: boolean; onQuickBuy: QuickBuyPress }>) {
  const { coin, pop } = row;
  return (
    <span className="tr-c1" role="cell">
      <span className={clsx(styles.picture, buyModeSlots.picture)}>
        <TileRing form="line" progress={coin.progress ?? (row.blast && coin.kind === "graduated" ? "graduated" : null)} src={coin.logo} symbol={coin.symbol} toneKey={coin.address} />
        {boosted && <PaidMark coin={coin.name} className={styles.paid} />}
      </span>
      <span className={clsx("k-row-main", buyModeSlots.lines)}>
        <span className={clsx("k-row-title k-name", styles.coinTitle)}>
          <Link destinationCoin={coin} aria-description={tradeDescription(pop)} className={clsx(kitSlots.trendingLink, buyModeSlots.name)} href={coin.href}>{coin.name}</Link>
          {row.blast ? <BlastTag href={coin.href} tip /> : null}
          {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} href={coin.href} tip /> : null}
          {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
          <TrendingQuickBuy onQuickBuy={onQuickBuy} row={row} />
        </span>
        <TrendingByline columns={columns} row={row} />
        {/* `RecentVolume` draws nothing for a complete zero, so skip the wrapper too: an empty flex item still takes the row's gap. */}
        {coin.activity?.recentVolume && !coin.activity.recentVolume.zero ? <span className={styles.inlineRecentVolume}><RecentVolume volume={coin.activity.recentVolume} /></span> : null}
        <RowBuyModeWords />
      </span>
    </span>
  );
}

/** The row's second line: ticker and age, creator, holders where their column is hidden, and "old" for held figures. */
function TrendingByline({ row, columns }: Readonly<{ row: RowData; columns: readonly TableColumn[] }>) {
  const { coin } = row;
  const held = (key: ListStat | "liq") => columns.includes(key) && coin.stats?.[key]?.old;
  const creator = coin.creator ? <CreatorLine className={styles.rowCreator} creator={coin.creator} />
    : row.detailsPending ? <CreatorPlaceholder className={styles.rowCreator} /> : null;
  return (
    <span className={clsx("k-row-sub", styles.coinSub)}>
      <span className={styles.identity}>{row.sub}</span>
      {coin.soloPrice ? <span className={clsx("num", columns.includes("price") ? styles.narrowPrice : styles.onlyPrice)}><span className="vh">Price </span><LiveRollText text={coin.soloPrice} /></span> : null}
      <NarrowActivity row={row} />
      {creator}
      <span className={styles.inlineHolders}>
        {row.detailsPending && coin.holders == null ? <FigurePlaceholder /> : <HolderCount change={coin.holderChange} count={coin.holders} notable={coin.standout?.holders} />}
      </span>
      {/* Held figures from a stalled feed: the row says "old" once, at the byline's end, and its stat cells go muted.
          `data-side`: only Net or Dev is held, so the word leaves with their columns, as it does with Liquidity's.
          `data-share`: only Top 10 or Dev is. */}
      {LIST_STATS.some(held)
        ? <span aria-hidden="true" className={styles.old} data-share={!held("net") || undefined} data-side={!held("top10") || undefined}>old</span>
        : held("liq") ? <span aria-hidden="true" className={clsx(styles.old, "tr-liq")}>old</span> : null}
    </span>
  );
}

/**
 * A rank-only row (details on the way) where the table hides Trades (740 px down) and Volume (640 px
 * down): those figures ride its byline in the creator's place, so they are never lost and the row
 * keeps its one-line height. Full rows show them nowhere else at those widths, as the kit does.
 */
function NarrowActivity({ row }: Readonly<{ row: RowData }>) {
  if (!row.detailsPending || (!row.volume && !row.trades)) return null;
  return (
    <span className={styles.narrowActivity}>
      {row.volume ? <span className={styles.narrowVolume} title={row.volumeLabel}>
        <span aria-hidden={row.volumeLabel ? "true" : undefined}>Vol {row.coin.activity?.volume.window} <LiveRollText text={row.volume} /></span>
        {row.volumeLabel ? <span className="vh">{row.volumeLabel}</span> : null}
      </span> : null}
      {row.trades ? <span className={styles.narrowTrades} title={row.trades.say}>
        <span aria-hidden="true">TX <LiveRollText text={row.trades.text} /></span><span className="vh">{row.trades.say}</span>
      </span> : null}
    </span>
  );
}

function TrendingQuickBuy({ row, onQuickBuy }: Readonly<{ row: RowData; onQuickBuy: QuickBuyPress }>) {
  const { buyMode, coin, quickBuy, quickSell } = row;
  if (!quickBuy) return null;
  // In Buy mode the whole row trades: the buttons step out and leave their room, so the name stays put.
  return (
    <span className={clsx(styles.buyDock, styles.paired, buyMode && styles.away)} data-sell={quickSell ? "" : undefined}>
      <QuickBuy amount={quickBuy.amount ?? ""} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes} busy={row.busy ?? false} disabled={!quickBuy.amount || (!quickBuy.enough && !quickBuy.routes)} form="desktop"
        label={quickBuyLabel(quickBuy, coin.name)} onClick={(event) => onQuickBuy(coin, event.shiftKey)} signs={quickBuy.signs} presale={Boolean(coin.presale)}
        tip={quickBuyTip(quickBuy, true)} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </span>
  );
}

function HoldersCell({ change, count, text, pending, notable }: Readonly<{ change?: RecentHolderChange; count?: number | null; text: string | null; pending: boolean; notable?: boolean }>) {
  const label = count == null ? undefined : holdersLabel(count);
  return (
    <span className={clsx("tr-n tr-hold", styles.holdersCell)} role="cell" title={label}>
      {text === null ? (pending ? <FigurePlaceholder /> : null) : <>
        <span className={clsx(styles.holderTotal, notable && standout.emphasis)}>
          <HolderIcon />
          <span aria-hidden={label ? "true" : undefined}><LiveRollText text={text} /></span>
          {label ? <span className="vh">{label}</span> : null}
        </span>
        <HolderChange change={change} />
      </>}
    </span>
  );
}

function TradesCell({ trades, pending }: Readonly<{ trades: RowData["trades"]; pending: boolean }>) {
  // Show nothing for nothing: a missing count leaves the cell empty, never a dash; a placeholder while the read is on the way.
  if (!trades) return <span className="tr-n tr-tx" role="cell">{pending ? <FigurePlaceholder /> : null}</span>;
  return <span className="tr-n tr-tx" role="cell">
    <span title={trades.say}><span aria-hidden="true"><LiveRollText text={trades.text} /></span><span className="vh">{trades.say}</span></span>
    {trades.buyPct === null ? null : <span aria-hidden="true" className="tr-bs"><i className={styles.buys} data-buys={Math.round(Math.min(Math.max(trades.buyPct, 0), 100))} /></span>}
  </span>;
}

/**
 * The move over one window, or "New" (or nothing) with its reason when there is none to show. Change is a required
 * comparison figure, so it keeps its place and says why a reading is missing; a placeholder while the read is on the way.
 * `other`: the other window's move, spoken after it only while its own column is hidden (kit.css hides `.tr-c2` at 840px).
 */
function ChangeCell({ change, className, window, pending, other, notable }: Readonly<{ change: TrendingChange | null; className: string; window: string; pending: boolean; other?: string; notable?: boolean }>) {
  return (
    <span className={className} role="cell">
      {change === null ? <NoFigure note={`No ${window} move read yet`} pending={pending} />
        : change.note ? <NoFigure note={change.note} text={change.text || undefined} />
          : <LiveDelta key={window} className={notable && change.dir === "up" ? standout.emphasis : undefined} dir={change.dir} label={change.say} text={change.text} />}
      {change?.period ? <span aria-hidden="true" className={clsx(styles.period, styles.moved)}>{change.period}</span> : null}
      {other ? <span className={clsx("vh", styles.otherMove)}>{`, ${other}`}</span> : null}
    </span>
  );
}

/**
 * A live figure cell: the digits that moved roll; the plain figure is what is spoken. A required figure passes `note`
 * and, when missing, keeps its place with the reason spoken; an optional one leaves its cell empty. While the read is
 * on the way (`pending`) the cell holds a placeholder.
 */
/** The reason an empty cell gives on hover and to a screen reader; none while the figure shows. */
function missingReason(text: string | null | undefined, reason: string | undefined): string | undefined {
  return text ? undefined : reason;
}

function Figure({ text, say, className, note, pending, notable, mark, pop, children }: Readonly<{ text: string | null | undefined; mark?: ReactNode; pop?: TradePop | null; say?: string; className?: string; note?: string; pending?: boolean; notable?: boolean; children?: ReactNode }>): ReactNode {
  return (
    // An empty cell carries its reason itself: the note inside it has no area for a pointer to rest on.
    <span className={clsx("tr-n", className, text && notable && standout.emphasis)} role="cell" title={text ? undefined : note}>
      {text ? (
        <>
          <span className={mark ? styles.marked : undefined}>{mark}<span aria-hidden="true" title={say}><LiveRollText text={text} /></span><TradeRise pop={pop} /></span>
          <span className="vh">{say ?? text}</span>
        </>
      ) : <>{pending || note ? <NoFigure note={note ?? "Loading"} pending={pending} /> : null}<TradeRise pop={pop} /></>}
      {children}
    </span>
  );
}

/**
 * A trader-stat cell. Blank means none (a share column has nothing to say for a coin without that
 * share), with the reason spoken and in a hover title when it is known (no dev wallet, holders not
 * tracked, no trades); a placeholder while the row's full read is on the way. A sold dev reads
 * "Sold" in red.
 */
function StatCell({ name, stat, pending }: Readonly<{ name: ListStat; stat: CoinStat | undefined; pending?: boolean }>) {
  if (stat?.none) return <span className={clsx("tr-n", statColumn(name))} role="cell" title={stat.say}><span className="vh">{stat.say}</span></span>;
  if (!stat) return <span className={clsx("tr-n", statColumn(name))} role="cell">{pending ? <NoFigure note={`${STAT_WORD[name]} loading`} pending /> : null}</span>;
  const text = stat.sold ? "Sold" : stat.text;
  return (
    <span className={clsx("tr-n", statColumn(name), styles.stat)} data-old={stat.old || undefined} data-sold={stat.sold || undefined} data-tone={stat.tone} role="cell">
      <span aria-hidden="true"><LiveRollText text={text} /></span>
      <span className="vh">{stat.say}</span>
    </span>
  );
}

/** The `First buy` cue's press in a row: the row's own ⚡ press, so it buys or opens Quick Buy as the ⚡ does. In Buy mode the row is the button. */
function firstBuyPress({ busy = false, buyMode, coin, quickBuy }: RowData, onQuickBuy: QuickBuyPress) {
  if (!quickBuy || buyMode) return undefined;
  return { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: () => onQuickBuy(coin, false), signs: quickBuy.signs, busy };
}
