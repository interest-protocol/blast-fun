"use client";

import clsx from "clsx";
import Link from "next/link";
import { useMemo, useRef, type CSSProperties } from "react";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { bxAgo, NO_VALUE } from "@blast/core/web/format.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { CoinVerifiedMark, ExternalIcon, PeopleIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SolidActivity, type SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { Sparkline } from "#web/components/charts/Sparkline.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import { encodeTradeAction } from "../coins/swap-model";
import { homeBuyRoute, homeCoinHref, homeCoinKey, tradeCoinOf } from "../coin-home/home-model";
import { usePriceTick } from "../coin-home/use-price-tick";
import { PresaleMark } from "../post/PostMedia";
import { statKey, type Trail } from "./app-home-live";
import { changeText, quickBuyAction, ringOf, type LiveFigures, type QuickBuy, type QuickPay } from "./app-home-model";
import { useSecondTick } from "./use-home-live";
import styles from "./AppHome.module.css";

export type { QuickBuy } from "./app-home-model";

type RowProps = Readonly<{
  coin: AppHomeCoin;
  column: AppHomeColumn;
  figures: LiveFigures;
  hot: boolean;
  solid: SolidCue | null;
  nowMs: number;
  quick: QuickBuy;
  trading: boolean;
  /** A real arrival into this column just now: the row glows once. */
  glow: number | null;
  /** The coin's live price line, drawn when the read has no history (a launch since the read). */
  trail: Trail | undefined;
  /** Watches the row so its pool streams while it is in view (only on a relay without the lane feed). */
  observe: ((node: HTMLElement | null) => void) | undefined;
}>;

const PAY_WORD: Readonly<Record<QuickPay, string>> = { sui: "SUI", usdc: "USDC" };

export function BoltIcon() {
  return <svg aria-hidden="true" className={styles.bolt} fill="currentColor" viewBox="0 0 24 24"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z" /></svg>;
}

/** The coin mark inside its bonding ring: the ring fills with the curve, gold from 90 %; a graduated coin has none. */
function RingMark({ coin, column, progressBps }: Readonly<{ coin: AppHomeCoin; column: AppHomeColumn; progressBps: number | null }>) {
  const ring = ringOf(progressBps, column);
  return <span className={styles.ringMark}>
    {ring ? <svg aria-hidden="true" className={styles.ring} data-gold={ring.gold || undefined} data-column={column} viewBox="0 0 48 48">
      <circle className={styles.ringTrack} cx="24" cy="24" pathLength={100} r="22.5" />
      <circle className={styles.ringFill} cx="24" cy="24" pathLength={100} r="22.5" strokeDasharray={`${ring.fill} 100`} />
    </svg> : null}
    <PresaleMark coinType={coin.coin_type} presaleId={homeCoinKey(coin)} size={34} src={coin.icon_url} />
    {ring ? <span className="sr-only">{Math.floor(ring.fill)}% bonded</span> : null}
  </span>;
}

function Links({ coin }: Readonly<{ coin: AppHomeCoin }>) {
  const { x, telegram, website } = coin.links;
  if (!x && !telegram && !website) return null;
  const open = { rel: "noopener noreferrer", target: "_blank" } as const;
  return <span className={styles.links}>
    {x ? <a {...open} aria-label={`${coin.symbol} on X`} href={x}><XLogo className={styles.linkIcon} /></a> : null}
    {telegram ? <a {...open} aria-label={`${coin.symbol} on Telegram`} href={telegram}><TelegramIcon className={styles.linkIcon} /></a> : null}
    {website ? <a {...open} aria-label={`${coin.symbol} website`} href={website}><ExternalIcon className={styles.linkIcon} /></a> : null}
  </span>;
}

/** Market cap; a change in its visible digits pulses once in its direction. */
function MarketCap({ figures }: Readonly<{ figures: LiveFigures }>) {
  const node = useRef<HTMLSpanElement>(null);
  const display = figures.marketCapUsd === null ? null : readableUsd(figures.marketCapUsd);
  usePriceTick(node, figures.marketCapUsd, display, figures.asOfMs);
  return <span className={clsx("num", styles.mcap)}>
    <span className="sr-only">Market cap </span><span data-slot="coin-mcap" ref={node}>{display ?? NO_VALUE}</span>
  </span>;
}

function Change({ figures }: Readonly<{ figures: LiveFigures }>) {
  const bps = figures.changeBps;
  return <span className={clsx("num", styles.change, bps !== null && bps > 0 && styles.up, bps !== null && bps < 0 && styles.down)} data-slot="coin-change">
    {changeText(bps, figures.changeWindow)}
  </span>;
}

function Volume({ figures }: Readonly<{ figures: LiveFigures }>) {
  return <span className={clsx("num", styles.volume)}><span className="sr-only">Volume </span>{figures.volumeUsd && figures.volumeUsd !== "0.00" ? `${readableUsd(figures.volumeUsd)} vol` : NO_VALUE}</span>;
}

/**
 * ⚡: opens Buy (a curve) or Swap (a graduated coin) with the coin chosen and, where the route can
 * spend it, the saved amount and slippage filled in; nothing signs here. Where it cannot (a curve
 * paid in another coin, a sale), ⚡ shows no amount.
 */
function QuickBuyButton({ coin, nowMs, quick, trading, card = false }: Readonly<{ coin: AppHomeCoin; nowMs: number; quick: QuickBuy; trading: boolean; card?: boolean }>) {
  const run = useShellActions();
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const { action, amount } = quickBuyAction(coin, route, tradeCoinOf(home, route), quick);
  const onClick = () => {
    if (!run("openTrade", encodeTradeAction(action))) window.location.assign(homeCoinHref(coin) ?? coinPagePath(coin.coin_type));
  };
  return <Button aria-haspopup="dialog" aria-label={amount ? `Buy ${coin.symbol}, ${quick.amount} ${PAY_WORD[quick.pay]}` : `Buy ${coin.symbol}`} className={clsx(styles.quick, card && styles.quickCard)} onClick={onClick} size="sm" variant="primary">
    <BoltIcon />{amount ? <span className="num">{quick.amount}</span> : null}
  </Button>;
}

/**
 * The read's price history, or the live trail when the read has none. The live price is the figure
 * beside it, not a tip per frame: each redraw restyles the page (about 130 ms per chart in a dev
 * build), so the trail adds a point at most every `TRAIL_STEP_MS`.
 */
function useSparkPoints(coin: AppHomeCoin, trail: Trail | undefined) {
  const { spark } = coin;
  return useMemo(() => spark.length ? spark.map(([at, price]) => [at, Number(price)] as const) : trail ?? [], [spark, trail]);
}

/** A coin's age, on Home's one shared second so a fresh launch visibly counts up. */
function Age({ launchedMs, nowMs: pageNowMs }: Readonly<{ launchedMs: number; nowMs: number }>) {
  const nowMs = useSecondTick(pageNowMs);
  return <span className="num"><span className="sr-only">Age </span>{bxAgo(launchedMs, nowMs)}</span>;
}

/** No market cap and no change yet (a launch before its first frame): the row shows only its ring and age. */
const unpriced = (figures: LiveFigures) => figures.marketCapUsd === null && figures.changeBps === null;

/**
 * A two-line row: ring, ticker and marks over age (New) or volume, holders and links; market cap
 * over its change on the right. Items that do not fit drop whole, never clipped. A phone keeps
 * market cap, change, and age or volume.
 */
export function AppHomeRow({ coin, column, figures, hot, solid, nowMs, quick, trading, glow, trail, observe }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  const key = homeCoinKey(coin);
  const spark = useSparkPoints(coin, trail);
  return <li className={styles.row} data-column={column} data-glow={glow === null ? undefined : true} data-list-row={key} data-stat={statKey(coin.coin_type)} key={glow ?? 0} ref={observe}>
    <RingMark coin={coin} column={column} progressBps={figures.progressBps} />
    <span className={styles.main}>
      <span className={styles.line1}>
        <Link className={clsx(styles.ticker, styles.stretch)} href={href} prefetch={false}>{coin.symbol}</Link>
        {coin.verified_team ? <CoinVerifiedMark /> : null}
        {hot ? <span className={styles.hot}>HOT</span> : null}
      </span>
      <span className={styles.line2}>
        {column === "new" && coin.launched_ms !== null ? <Age launchedMs={coin.launched_ms} nowMs={nowMs} /> : <Volume figures={figures} />}
        {figures.holders === null ? null : <span className={clsx("num", styles.holders)}>{figures.holders.toLocaleString("en-US")}<span className="sr-only"> holders</span><PeopleIcon className={styles.linkIcon} /></span>}
        <Links coin={coin} />
        <SolidActivity limitRestarts cue={solid} />
      </span>
    </span>
    {column === "graduated" ? <Sparkline className={styles.spark} height={28} points={spark} width={48} /> : null}
    {unpriced(figures) ? <span /> : <span className={styles.figures}>
      <MarketCap figures={figures} />
      <Change figures={figures} />
    </span>}
    <QuickBuyButton coin={coin} nowMs={nowMs} quick={quick} trading={trading} />
  </li>;
}

/** The grid's card: a square image with the live price line over its lower third; the bonding bar; name; ticker; market cap and age; ⚡. */
export function AppHomeCard({ coin, column, figures, hot, solid, nowMs, quick, trading, glow, trail, observe }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  const ring = ringOf(figures.progressBps, column);
  const spark = useSparkPoints(coin, trail);
  const priced = !unpriced(figures);
  return <li className={styles.card} data-column={column} data-glow={glow === null ? undefined : true} data-list-row={homeCoinKey(coin)} data-stat={statKey(coin.coin_type)} key={glow ?? 0} ref={observe}>
    <span className={styles.cardArt}>
      <span aria-hidden="true" className={styles.cardImage}><CoinArtwork coinType={coin.coin_type} fallbackId={homeCoinKey(coin)} size={160} src={coin.icon_url} /></span>
      {spark.length > 1 ? <Sparkline className={styles.cardSpark} height={40} points={spark} width={160} /> : null}
      {hot ? <span className={clsx(styles.hot, styles.cardHot)}>HOT</span> : null}
    </span>
    {ring ? <span aria-hidden="true" className={styles.cardBar} data-gold={ring.gold || undefined} style={{ "--fill": `${ring.fill}%` } as CSSProperties} /> : null}
    {ring ? <span className="sr-only">{Math.floor(ring.fill)}% bonded</span> : null}
    <Link className={clsx(styles.cardName, styles.stretch)} href={href} prefetch={false}>{coin.name}</Link>
    <span className={styles.cardSub}><span className={styles.cardSymbol}>{coin.symbol}</span>{coin.verified_team ? <CoinVerifiedMark /> : null}{priced ? <Change figures={figures} /> : null}</span>
    <span className={styles.cardFigures}>
      {priced ? <MarketCap figures={figures} /> : null}
      {coin.launched_ms !== null ? <>{priced ? <span aria-hidden="true">·</span> : null}<Age launchedMs={coin.launched_ms} nowMs={nowMs} /></> : null}
    </span>
    <SolidActivity limitRestarts cue={solid} />
    <QuickBuyButton card coin={coin} nowMs={nowMs} quick={quick} trading={trading} />
  </li>;
}
