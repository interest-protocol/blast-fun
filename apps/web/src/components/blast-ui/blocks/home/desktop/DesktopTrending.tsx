"use client";

import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { Delta } from "../../../kit/Delta.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { SortButton } from "../../../kit/SortButton.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { useRankHold } from "../use-rank-hold.ts";
import { RecentVolume } from "../CoinActivity.tsx";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { popView, quickBuyLabel, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { HolderChange, HolderCount, HolderIcon } from "../HolderCount.tsx";
import { holdersLabel, type RecentHolderChange } from "../holder-count-text.ts";
import { STAT_WORD, type StatKey } from "../coin-stats.ts";
import styles from "./DesktopTrending.module.css";

/** A column the table sorts by. */
export type TrendingColumn = "price" | "c1" | "c2" | "vol" | "mc" | "liq" | "hold" | "tx" | ExtraStat;

/** The trader-stat columns after Trades, in the order shown; each appears only when a shown row has it. */
export const EXTRA_STATS = ["net", "top10", "dev", "snipers", "insiders", "bundled", "fees", "pros"] as const satisfies readonly StatKey[];
export type ExtraStat = (typeof EXTRA_STATS)[number];

const EXTRA_SPOKEN: Readonly<Record<ExtraStat, string>> = {
  net: "Net buy", top10: "Top 10 holders' share", dev: "Dev share", snipers: "Snipers' share",
  insiders: "Insiders' share", bundled: "Bundled share", fees: "Fees paid", pros: "Pro traders holding",
};

/** An extra column's track and the coin column's floor, in px (the module CSS uses the same rem). */
const STAT_TRACK = 68;
const CREATOR_TRACK = 128;
const TRACK_GAP = 10;
const COIN_FLOOR = 220;

/**
 * Which extra columns fit: they are dropped from the end (Creator first, then the last stat) until
 * the coin column keeps its floor. `room` is the coin column's width with no extra column shown.
 */
export function fittingExtras(stats: readonly ExtraStat[], creator: boolean, room: number | null): Readonly<{ stats: readonly ExtraStat[]; creator: boolean }> {
  if (room === null) return { stats, creator };
  let spare = room - COIN_FLOOR;
  const kept: ExtraStat[] = [];
  for (const key of stats) {
    if (spare < STAT_TRACK + TRACK_GAP) break;
    spare -= STAT_TRACK + TRACK_GAP;
    kept.push(key);
  }
  return { stats: kept, creator: creator && kept.length === stats.length && spare >= CREATOR_TRACK + TRACK_GAP };
}

/** The extra columns' grid tracks after the kit's own. */
function extraTracks(stats: number, creator: boolean): string {
  return [stats > 0 ? `repeat(${stats}, ${STAT_TRACK / 16}rem)` : "", creator ? `${CREATOR_TRACK / 16}rem` : ""].join(" ").trim();
}

function extrasWidth(stats: number, creator: boolean): number {
  return stats * (STAT_TRACK + TRACK_GAP) + (creator ? CREATOR_TRACK + TRACK_GAP : 0);
}

/**
 * Fits the extra columns to the table: measures the coin column, adds back what the extras shown
 * now take, and keeps as many as leave it its floor. The tracks are set through the CSSOM (the
 * page's CSP drops server-rendered style attributes).
 */
function useExtraColumns(table: RefObject<HTMLDivElement | null>, coinHead: RefObject<HTMLSpanElement | null>, stats: readonly ExtraStat[], creator: boolean) {
  const [room, setRoom] = useState<number | null>(null);
  const fit = fittingExtras(stats, creator, room);
  const shownWidth = extrasWidth(fit.stats.length, fit.creator);
  const tracks = extraTracks(fit.stats.length, fit.creator);
  useLayoutEffect(() => {
    table.current?.style.setProperty("--tr-x", tracks);
  }, [table, tracks]);
  useLayoutEffect(() => {
    const head = coinHead.current;
    if (!head || (stats.length === 0 && !creator)) return;
    const measure = () => setRoom(Math.round(head.getBoundingClientRect().width) + shownWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, [coinHead, shownWidth, stats.length, creator]);
  return fit;
}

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
  /** What the chart column says, e.g. "+12% over 24 hours". */
  chartSay: string;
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
  onSort: (key: TrendingColumn) => void;
  onQuickBuy: QuickBuyPress;
}>;

type Head = Readonly<{ key: TrendingColumn | null; label: string; cls: string; spoken?: string }>;

export function DesktopTrending({ label, timeframe, other, liquidity, rows, motionVersion = 0, sort, onSort, onQuickBuy }: DesktopTrendingProps) {
  const { rows: shown, inactive, controls, paused } = useRankHold(rows, (row) => row.coin.key);
  const showLiquidity = liquidity && shown.some((row) => row.liquidity != null);
  const hasBuy = shown.some((row) => row.quickBuy !== null);
  const showHolders = shown.some((row) => row.holders !== null);
  const table = useRef<HTMLDivElement>(null);
  const coinHead = useRef<HTMLSpanElement>(null);
  const extras = useExtraColumns(table, coinHead,
    EXTRA_STATS.filter((key) => shown.some((row) => row.coin.stats?.[key] !== undefined)),
    shown.some((row) => row.coin.creator !== undefined));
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
    ...extras.stats.map((key) => ({ key, label: STAT_WORD[key], cls: "", spoken: EXTRA_SPOKEN[key] })),
  ];
  const hasExtras = extras.stats.length > 0 || extras.creator;
  return (
    // react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- Responsive grid rows and cells keep explicit table semantics when tracks disappear.
    <div aria-label={label} className={clsx("tr-tbl", !showLiquidity && styles.noLiq, !showHolders && styles.noHold, hasBuy && styles.withBuy, hasExtras && styles.extras)} ref={table} role="table">
      <div className="tr-hd" role="row">
        <span className="tr-h0" role="columnheader">#</span>
        <span ref={coinHead} role="columnheader">Coin</span>
        {heads.map((head) => head.key === null
          ? <span className={`tr-h${head.cls}`} key={head.label} role="columnheader">{head.label}</span>
          : <SortHead head={head as Head & { key: TrendingColumn }} key={head.key} onSort={onSort} sort={sort} />)}
        {extras.creator ? <span className={`tr-h ${styles.creatorHead}`} role="columnheader">Creator</span> : null}
      </div>
      <RankMotion group={`${timeframe}:${motionVersion}`} order={JSON.stringify(shown.map((row) => row.coin.key))} paused={paused} role="rowgroup" {...controls}>
        {shown.map((row, index) => {
          const missing = inactive.has(row.coin.key);
          return <div data-list-row={row.coin.key} inert={missing} key={row.coin.key} role="presentation">
            <TrendingRow extras={extras} timeframe={timeframe} holders={showHolders} liquidity={showLiquidity} onQuickBuy={missing ? () => {} : onQuickBuy}
              rank={paused ? (rows[0]?.rank ?? 1) + index : row.rank} row={row} />
          </div>;
        })}
      </RankMotion>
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

function TrendingRow({ row, rank, liquidity, holders, extras, onQuickBuy, timeframe }: Readonly<{
  row: DesktopTrendingRow; rank: number; liquidity: boolean; holders: boolean; onQuickBuy: QuickBuyPress; timeframe: string;
  extras: Readonly<{ stats: readonly ExtraStat[]; creator: boolean }>;
}>) {
  const { coin } = row;
  return (
    <div className="tr-r" data-tr={coin.symbol} role="row">
      <span className="tr-c0 num" role="cell"><span>{rank}</span></span>
      <TrendingCoinCell row={row} onQuickBuy={onQuickBuy} />
      <Figure note={row.detailsPending ? "Price unavailable" : "No price for this coin yet"} say={row.price?.say} text={row.price?.text} />
      <ChangeCell change={row.c1} className="tr-n" window="this window" />
      <ChangeCell change={row.c2} className="tr-n tr-c2" window="the other window" />
      <span className="tr-sp" role="cell">
        {hasSpark(coin.spark) ? <Sparkline form="table-s" values={coin.spark} /> : null}
        <span className="vh">{row.chartSay}</span>
      </span>
      <Figure empty={coin.activity?.firstBuy ? "First buy" : undefined} key={`volume-${timeframe}`} className="tr-vol" note={row.volumeLabel ?? "Volume unavailable"} say={row.volumeLabel} text={row.volume}>
        {coin.activity?.recentVolume ? <RecentVolume volume={coin.activity.recentVolume} /> : null}
      </Figure>
      <Figure className="tr-cap" note={row.detailsPending ? "Market cap unavailable" : "No market cap until this coin has a price"} text={coin.marketCap} />
      {liquidity ? <span aria-label={coin.activity?.liquidity?.label} className="tr-n tr-liq" role="cell" title={coin.activity?.liquidity?.label}>
        {row.liquidity ? <LiveRollText text={row.liquidity} /> : null}
      </span> : null}
      {holders ? <HoldersCell change={coin.holderChange} count={coin.holders} text={row.holders} /> : null}
      <TradesCell key={`trades-${timeframe}`} trades={row.trades} />
      {extras.stats.map((key) => <StatCell key={key} stat={coin.stats?.[key]} />)}
      {extras.creator ? <CreatorCell creator={coin.creator} /> : null}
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
    <span className={clsx(styles.buyDock, quickSell && styles.paired, (quickBuy.amount?.length ?? 0) > 8 && styles.longPreset)} data-sell={quickSell ? "" : undefined}>
      <QuickBuy amount={quickBuy.amount ?? ""} coin={quickBuy.coin} busy={row.busy ?? false} disabled={!quickBuy.amount || !quickBuy.enough} form="desktop"
        label={quickBuyLabel(quickBuy, coin.name)} onClick={() => onQuickBuy(coin, false)} />
      {quickSell ? <PortfolioSell compact name={coin.name} {...quickSell} /> : null}
    </span>
  );
}

function CompactTrendingActivity({ row }: Readonly<{ row: DesktopTrendingRow }>) {
  if (!row.detailsPending || (!row.volume && !row.trades)) return null;
  return <span className={`k-row-sub ${styles.compactActivity}`}>
    {row.volume ? <span className={styles.compactVolume} title={row.volumeLabel}>Vol {row.coin.activity?.volume.window} <LiveRollText text={row.volume} /></span> : null}
    {row.trades ? <span className={styles.compactTrades} title={row.trades.say}><LiveRollText text={row.trades.text} /></span> : null}
  </span>;
}

function HoldersCell({ change, count, text }: Readonly<{ change?: RecentHolderChange; count?: number | null; text: string | null }>) {
  const label = count == null ? undefined : holdersLabel(count);
  return (
    <span className={`tr-n tr-hold ${styles.holdersCell}`} role="cell" title={label}>
      {text === null ? <NoFigure note="Holder count unavailable" /> : <>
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
  if (!trades) return <span className="tr-n tr-tx" role="cell"><NoFigure note="No separate trade count in this window" /></span>;
  return <span className="tr-n tr-tx" role="cell">
    <span title={trades.say}><span aria-hidden="true"><LiveRollText text={trades.text} /></span><span className="vh">{trades.say}</span></span>
    {trades.buyPct === null ? null : <span aria-hidden="true" className="tr-bs"><i className={styles.buys} data-buys={Math.round(Math.min(Math.max(trades.buyPct, 0), 100))} /></span>}
  </span>;
}

/** The move over one window, or the dash (or "New") with its reason when there is none to show. */
function ChangeCell({ change, className, window }: Readonly<{ change: TrendingChange | null; className: string; window: string }>) {
  return (
    <span className={className} role="cell">
      {change === null ? <NoFigure note={`No move read over ${window} yet`} />
        : change.note ? <NoFigure note={change.note} text={change.text || undefined} />
          : <Delta dir={change.dir} label={change.say} text={change.text} />}
    </span>
  );
}

/** A live figure cell: the digits that moved roll; the plain figure is what is spoken. */
function Figure({ text, say, className, note, empty, children }: Readonly<{ text: string | null | undefined; say?: string; className?: string; note: string; empty?: string; children?: ReactNode }>): ReactNode {
  return (
    <span className={clsx("tr-n", className)} role="cell">
      {text ? (
        <>
          <span aria-hidden="true" title={say}><LiveRollText text={text} /></span>
          <span className="vh">{say ?? text}</span>
        </>
      ) : <NoFigure note={note} text={empty} />}
      {children}
    </span>
  );
}

/** A trader-stat cell. Blank means none: a share column has nothing to say for a coin without that share. */
function StatCell({ stat }: Readonly<{ stat: NonNullable<DesktopCoin["stats"]>[StatKey] }>) {
  if (!stat) return <span className="tr-n" role="cell" />;
  return (
    <span className={clsx("tr-n", styles.stat)} data-sold={stat.sold || undefined} data-tone={stat.tone} role="cell" title={stat.say}>
      <span aria-hidden="true"><LiveRollText text={stat.text} /></span>
      <span className="vh">{stat.say}</span>
    </span>
  );
}

function CreatorCell({ creator }: Readonly<{ creator: DesktopCoin["creator"] }>) {
  return (
    <span className={styles.creatorCell} role="cell" title={creator?.say}>
      {creator ? <>
        <span aria-hidden="true" className={clsx(styles.creatorName, creator.named === false && "num")}>{creator.name}</span>
        {creator.followers ? <span aria-hidden="true" className={styles.creatorFollowers}>{creator.followers}</span> : null}
        <span className="vh">{creator.say ?? creator.name}</span>
      </> : null}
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
