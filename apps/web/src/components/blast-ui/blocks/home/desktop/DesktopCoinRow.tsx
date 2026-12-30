"use client";

import { ProgressBar } from "../../../ProgressBar.tsx";
import { SkeletonLine } from "../../../Skeleton.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { readableUsdPrice } from "#web/lib/market-format.ts";

import { TradeFlash } from "../TradeFlash.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useId, useState, type ReactNode } from "react";

import { SPOKEN_WINDOW } from "#web/lib/home-window.ts";
import { DotsIcon, PeopleIcon, ScheduleIcon } from "../../../Icons.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy, QuickBuyDock } from "../../../kit/QuickBuy.tsx";
import { RowSignals } from "../RowSignals.tsx";
import { CautionMark, HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { TileRing } from "../../../kit/Tile.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { useBefore } from "../use-before.ts";
import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import { CoinLinks } from "./CoinLinks.tsx";
import { leadFigure, quickBuyLabel, quickBuyTip, rowLabel, tradeDescription, type DesktopCoin, type QuickBuyPress, type QuickBuySetting, type TradePop } from "./coin.ts";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import type { FirstBuyPress } from "../CoinActivity.tsx";
import { BuyModeFace, BuyModeWords } from "./BuyMode.tsx";
import { buyModeSlots } from "./buy-mode-slots.ts";
import type { BuyModeCoin } from "./buy-mode.ts";
import styles from "./DesktopCoinRow.module.css";
import standout from "../Standout.module.css";
import { progressLead } from "../RowProgress.tsx";
import { PresaleLead, SaleRaiseFigures } from "../PresaleTag.tsx";

export type DesktopLaneKey = "new" | "graduating" | "graduated";

export type DesktopCoinRowProps = Readonly<{
  coin: DesktopCoin;
  holderRisk?: ReactNode;
  /** The lane it sits in: New shows the age; Graduated draws the line row with its chart and chevron. */
  lane: DesktopLaneKey;
  /** The footer's quick-buy amount; null hides the bolt (the pay coin's own row). */
  quickBuy: QuickBuySetting | null;
  quickSell?: QuickSellControl;
  /** Buy mode is on: the whole row trades, so its ⚡ and Sell step out and leave their room. */
  buyMode?: BuyModeCoin;
  /** This row's buy is on its way. */
  busy?: boolean;
  onQuickBuy: QuickBuyPress;
  /** The latest trade on this coin; a new `id` briefly replaces the secondary figures. */
  pop?: TradePop | null;
  /** The lane's arrival count when this coin just landed on top; its parity replays the slide-in. */
  arrival?: number;
}>;

/**
 * A desktop Home lane row (`CoinRow`). The quick buy floats in on hover or keyboard focus (kit.css).
 */
export function DesktopCoinRow({ coin, holderRisk, lane, quickBuy, quickSell, buyMode, busy = false, onQuickBuy, pop, arrival }: DesktopCoinRowProps) {
  const holderId = useId();
  const [preview, setPreview] = useState(false);
  // In Buy mode the card would hide the coin beside it, which still takes the press.
  const shown = preview && !buyMode;
  const before = useBefore(coin, Boolean(pop));
  const arrived = arrival ? (arrival % 2 ? "arr-a" : "arr-b") : undefined;
  // A never-traded coin's `First buy` is the row's ⚡ press, as on the card.
  const firstBuy: FirstBuyPress | undefined = coin.activity?.firstBuy && quickBuy && !buyMode
    ? { label: `First buy: ${quickBuyLabel(quickBuy, coin.name)}`, onPress: (event) => onQuickBuy(coin, event.shiftKey), signs: quickBuy.signs, busy }
    : undefined;
  return (
    <HoverTip say={coin.name} open={shown} onOpenChange={(open, { reason }) => {
      if (reason === "escape-key") setPreview(open);
    }} detail={<CoinDetails coin={coin} holderId={holderId} holderRisk={holderRisk} />}>
      <div className={clsx("k-qb", quickBuy && (buyMode ? tradeStyles.room : tradeStyles.dock), quickSell && tradeStyles.row)} data-t={coin.symbol}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setPreview(true); }}
        onPointerLeave={() => setPreview(false)}
        onFocusCapture={(event) => { if (event.target.matches(":focus-visible")) setPreview(true); }}
        onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPreview(false); }}>
        <CoinRow holderId={shown && !coin.presale ? holderId : undefined} pop={pop} arrived={arrived} before={before} buyMode={buyMode} coin={coin} firstBuy={firstBuy} lane={lane} />
        {!buyMode && <RowQuickBuy busy={busy} coin={coin} onQuickBuy={onQuickBuy} quickBuy={quickBuy} quickSell={quickSell} />}
        <BuyModeFace coin={buyMode} />
      </div>
    </HoverTip>
  );
}

function RowQuickBuy({ busy, coin, onQuickBuy, quickBuy, quickSell }: Pick<DesktopCoinRowProps, "busy" | "coin" | "onQuickBuy" | "quickBuy" | "quickSell">) {
  if (!quickBuy) return null;
  return (
    <QuickBuyDock place="row">
      <QuickBuy belowQuote amount={quickBuy.amount ?? ""} busy={busy} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes}
        disabled={!quickBuy.amount || (!quickBuy.enough && !quickBuy.routes)} form="desktop" label={quickBuyLabel(quickBuy, coin.name)} signs={quickBuy.signs} presale={Boolean(coin.presale)} onIntent={quickBuy.onIntent}
        tip={quickBuyTip(quickBuy, true)} onClick={(event) => onQuickBuy(coin, event.shiftKey)} />
      {quickSell ? <PortfolioSell belowQuote compact name={coin.name} {...quickSell} /> : null}
    </QuickBuyDock>
  );
}

type Before = ReturnType<typeof useBefore>;

type RowProps = Readonly<{ coin: DesktopCoin; before: Before; arrived?: string; lane: DesktopLaneKey }>;

function RowLinks({ coin }: Readonly<{ coin: DesktopCoin }>) {
  const { x, web, telegram } = coin.links;
  const count = [x, web, telegram, coin.postQuantum].filter(Boolean).length;
  const copyLabel = `Copy ${coin.name} address`;
  if (!count) return <CopyControl aria-label={copyLabel} value={coin.address} />;
  const label = `Links for ${coin.symbol}`;
  const links = (
    <>
      {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
      <CoinLinks className={kitSlots.rowSocial} coin={coin} />
    </>
  );
  return (
    <>
      <CopyControl className={styles.inlineCopy} aria-label={copyLabel} value={coin.address} />
      <span className={styles.options} data-count={count}>
        <span className={styles.links}>{links}</span>
        <KitPopover>
          <KitPopoverTrigger aria-label={label} className={clsx(kitSlots.rowControl, styles.more)}><DotsIcon /></KitPopoverTrigger>
          <KitPopoverPanel title={label}>
            <div className={styles.actions}><CopyControl aria-label={copyLabel} value={coin.address} />{links}</div>
          </KitPopoverPanel>
        </KitPopover>
      </span>
    </>
  );
}

/**
 * One row for every lane: one stretched link to the coin, the ringed tile with the verified check
 * on its corner, the ticker once with copy and the coin's own links beside it, one gray meta line,
 * and the live market cap and change. The name is not drawn: beside the ticker it repeated itself
 * ("Blast Cat / BCAT") and pushed Graduated rows to three lines (Jose, 2026-12-08); the link's
 * label and the coin page still say it. Graduated keeps its day chart and leaves out the age.
 */
function CoinRow({ holderId, pop, buyMode, coin, before, arrived, lane, firstBuy }: RowProps & Readonly<{ holderId?: string; pop?: TradePop | null; buyMode?: BuyModeCoin; firstBuy?: FirstBuyPress }>) {
  const graduated = lane === "graduated";
  const paid = usePaidCoin(coin.key);
  const progress = progressLead(lane === "graduating" || Boolean(coin.presale), coin.progress, coin.activity?.firstBuy);
  return (
    <div className={clsx("k-row lr2", styles.row, arrived)} data-first-buy={firstBuy ? true : undefined}>
      <TradeFlash pop={pop} />
      <PreviewLink coin={coin} lane={lane} pop={pop} holderId={holderId} />
      <span className={clsx(styles.tile, buyModeSlots.picture)} data-coin-tile="">
        <TileRing form="desktop" progress={graduated ? null : coin.progress} progressWord={coin.presale && "Raised"} src={coin.logo} symbol={coin.symbol} toneKey={coin.address} />
        {coin.verified || coin.verifiedCommunity ? <span className={styles.verified} data-coin-check=""><VerifiedMark community={coin.verifiedCommunity} href={coin.href} size="s" tip /></span> : null}
        {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      </span>
      <span className={clsx("k-row-main", styles.main, buyModeSlots.lines)}>
        <span className={clsx("lr2-l1", styles.line)}>
          <b className={clsx(styles.ticker, buyModeSlots.name)} data-long={coin.symbol.length > 14 || undefined}><Ticker bare symbol={coin.symbol} /></b>
          {coin.hot ? <HotTag form="desktop" href={coin.href} tip /> : null}
          <RowLinks coin={coin} />
        </span>
        <CoinMeta board lead={coin.presale ? <PresaleLead allowlisted={coin.presale.allowlisted}>{progress}</PresaleLead> : progress}
          pop={pop} activity={coin.activity} age={coin.presale?.clock ?? (lane === "new" ? coin.age : null)} holderChange={coin.holderChange} backers={coin.presale?.backers} holders={coin.holders} onFirstBuy={firstBuy} oneLine standout={coin.standout} />
        <BuyModeWords coin={buyMode} />
      </span>
      {!coin.presale && <RowSignals coin={coin} />}
      <RowFigures before={before} coin={coin} />
    </div>
  );
}

/**
 * The row's end column: a presale with no market yet shows its raise against the target, any other
 * coin its live market cap and change.
 */
function RowFigures({ coin, before }: Readonly<{ coin: DesktopCoin; before: Before }>) {
  if (coin.presale && !coin.marketCap) return <SaleRaiseFigures presale={coin.presale} />;
  const lead = leadFigure(coin);
  return (
    <span className="num lr-end" data-cap={lead?.text} data-change={Boolean(coin.change)}>
      {/* A figure nobody knows yet shows nothing: a dash or "New" in a number column reads as broken. */}
      {lead ? <span className={clsx("lr-mc", styles.cap, coin.standout?.marketCap && standout.emphasis)}>
        {coin.thinCap ? <CautionMark href={coin.href} say={coin.thinCap} /> : null}
        <span aria-hidden="true"><RollText before={before.marketCap} text={lead.text} tick={before.tick} /></span>
      </span> : null}
      {coin.change ? <Delta before={before.change} className={clsx(coin.standout?.change && coin.change.dir === "up" && standout.emphasis)} digits dir={coin.change.dir} flash hidden period={coin.change.period} text={coin.change.text} tick={before.tick} /> : null}
    </span>
  );
}

function periodHeading(period: string) {
  const windows: Readonly<Record<string, string>> = SPOKEN_WINDOW;
  return `Last ${windows[period] ?? period}`;
}

function CoinDetails({ coin, holderId, holderRisk }: { coin: DesktopCoin; holderId: string; holderRisk?: ReactNode }) {
  const { activity, stats, priceUsd } = coin;
  const dev = stats?.dev && !stats.dev.none ? stats.dev : null;
  const holders = !coin.presale || coin.holders != null || activity?.largest || dev;
  return <>
    <div><strong>{coin.symbol}</strong> {priceUsd && <span>{readableUsdPrice(priceUsd)}</span>}</div>
    {coin.presale && <PresaleDetails presale={coin.presale} progress={coin.progress} />}
    {activity?.liquidity && <div>Liquidity<b>{activity.liquidity.text}</b></div>}
    <TradingDetails coin={coin} />
    {holders && <section id={holderId} className={styles.details}>
      <h3><PeopleIcon />Holder snapshot</h3>
      {coin.presale ? <HolderCounts holders={coin.holders} largest={activity?.largest} />
        : holderRisk ?? <HolderRisk level="Unrated" holders={coin.holders} largest={activity?.largest} share={stats?.top10} />}
      {dev && <div>Dev<b>{dev.sold ? "Sold" : dev.text}{dev.old && " · old"}</b></div>}
    </section>}
  </>;
}

/** A coin still raising has no market to read, so its card shows the raise: how far it is, how long is left, who is in and who can join. */
function PresaleDetails({ presale: { raised, target, backers, clock, allowlisted }, progress }: Readonly<{ presale: NonNullable<DesktopCoin["presale"]>; progress: DesktopCoin["progress"] }>) {
  return <section className={styles.details}>
    <h3><ScheduleIcon name="next" />Presale</h3>
    {progress != null && <ProgressBar pct={progress} small />}
    <div>Raised<b>{raised}{progress != null && ` · ${Math.floor(progress)}%`}</b></div>
    <div>Target<b>{target}</b></div>
    <div>Status<b>{clock}</b></div>
    <div>Backers<b>{backers.toLocaleString("en-US")}</b></div>
    {allowlisted !== undefined && <div>Open to<b>{allowlisted ? "Allowlist" : "Anyone"}</b></div>}
  </section>;
}

function tradingFigures(activity: DesktopCoin["activity"]) {
  return activity && (activity.volume.text || activity.trades || activity.tradeSides || activity.flow) ? activity : null;
}

function TradingDetails({ coin }: { coin: DesktopCoin }) {
  const { spark, sparkTrend, sparkPeriod, sparkSpan = sparkPeriod } = coin;
  const chart = hasSpark(spark) ? <Sparkline series={coin.sparkSeries} values={spark} trend={sparkTrend} form="table" /> : null;
  const figures = tradingFigures(coin.activity);
  // A short window can fall back to the day chart or a live trail. Keep that line outside the totals.
  const separate = chart && (!figures || sparkPeriod !== figures.volume.window);
  return <>
    {separate && <section className={styles.details}>
      <h3><ScheduleIcon name="next" />{sparkPeriod && sparkPeriod !== "Live" ? `Chart · ${sparkSpan}` : "Live chart"}</h3>
      {chart}
    </section>}
    {!chart && !coin.presale && <div>Chart<b>Awaiting history</b></div>}
    {figures && <section className={styles.details}>
      <h3><ScheduleIcon name="next" />{periodHeading(figures.volume.window)}</h3>
      {!separate && chart}
      <FlowDetails activity={figures} />
    </section>}
  </>;
}

function FlowDetails({ activity }: { activity: NonNullable<DesktopCoin["activity"]> }) {
  const { volume, flow, trades, tradeSides } = activity;
  return <>
    {volume.text && <div>{volume.partial ? "Priced volume" : "Total volume"}<b>{volume.text}</b></div>}
    {flow?.bought && <div>Buy volume<b className={styles.buys}>{flow.bought}</b></div>}
    {flow?.sold && <div>Sell volume<b className={styles.sells}>{flow.sold}</b></div>}
    {tradeSides ? <div>
      <span>Buys <b className={styles.buys}>{tradeSides.buys}</b></span>
      <span>Sells <b className={styles.sells}>{tradeSides.sells}</b></span>
    </div> : trades && <div>Trades<b>{trades.text}</b></div>}
  </>;
}

function PreviewLink({ coin, lane, pop, holderId }: Pick<DesktopCoinRowProps, "coin" | "lane" | "pop"> & { holderId?: string }) {
  const trading = tradingDescription(coin, pop);
  const describedBy = holderId && trading ? `${holderId}-trading ${holderId}` : holderId;
  return <>
    <Link destinationCoin={coin} aria-describedby={describedBy} aria-description={previewDescription(coin, trading)} aria-label={rowLabel(coin, lane !== "graduating")} className={kitSlots.rowLink} href={coin.href} />
    {holderId && trading && <span hidden id={`${holderId}-trading`}>{trading}</span>}
  </>;
}

function tradingDescription({ activity }: DesktopCoin, pop: DesktopCoinRowProps["pop"]) {
  const flow = activity?.flow;
  return [
    tradeDescription(pop),
    activity && flow && periodHeading(activity.volume.window),
    flow?.bought && `Buy volume ${flow.bought}`,
    flow?.sold && `Sell volume ${flow.sold}`,
    !activity?.tradeSides && activity?.trades?.label,
  ].filter(Boolean).join(". ");
}

function previewDescription({ activity, stats }: DesktopCoin, trading: string) {
  return [
    trading,
    stats?.top10?.say,
    stats?.dev?.say,
    activity?.largest && `Largest holder at snapshot ${activity.largest}`,
  ].filter(Boolean).join(". ");
}

type HolderCountsProps = Readonly<{ holders?: number | null; largest?: string }>;

function HolderCounts({ holders, largest }: HolderCountsProps) {
  return <>
    {holders != null && <div>Holders<b>{holders.toLocaleString("en-US")}</b></div>}
    {largest && <div>Largest holder<b>{largest}</b></div>}
  </>;
}

/** The snapshot's holder lines. The count and the largest holder come with the level, so the ones shown are the ones graded. */
export function HolderRisk({ level, holders, largest, warning, atGraduation, share }: HolderCountsProps & Readonly<{
  /** Null while it is read: a skeleton at a level's size. */
  level: string | null;
  warning?: Readonly<{ label: string; value: string }>;
  atGraduation?: boolean;
  share?: NonNullable<DesktopCoin["stats"]>["top10"];
}>) {
  return <>
    <HolderCounts holders={holders} largest={largest} />
    <div>Risk<b className={styles.risk} data-level={level ?? "pending"}>{level ?? <SkeletonLine label="Checking risk" />}</b></div>
    {warning && <div>
      <span>{warning.label}{atGraduation && " at graduation"}</span>
      <b className={styles.risk} data-level={level ?? undefined}>{warning.value}</b>
    </div>}
    {share && !share.none && <div>Top 10<b>{share.text}{share.old && " · old"}</b></div>}
  </>;
}
