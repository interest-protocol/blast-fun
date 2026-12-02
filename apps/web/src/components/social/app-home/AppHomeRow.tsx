"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRef } from "react";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { bxAgo, NO_VALUE, signPct } from "@blast/core/web/format.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { CoinVerifiedMark, ExternalIcon, PeopleIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { SolidActivity, type SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { Sparkline } from "#web/components/charts/Sparkline.tsx";
import { readableUsd } from "#web/lib/market-format.ts";

import { encodeTradeAction } from "../coins/swap-model";
import { homeBuyRoute, homeCoinHref, homeCoinKey, tradeCoinOf } from "../coin-home/home-model";
import { usePriceTick } from "../coin-home/use-price-tick";
import { PresaleMark } from "../post/PostMedia";
import { ringOf, type LiveFigures, type QuickPay } from "./app-home-model";
import styles from "./AppHome.module.css";

export type QuickBuy = Readonly<{ amount: string; pay: QuickPay }>;

type RowProps = Readonly<{
  coin: AppHomeCoin;
  column: AppHomeColumn;
  figures: LiveFigures;
  hot: boolean;
  solid: SolidCue | null;
  nowMs: number;
  quick: QuickBuy;
  trading: boolean;
}>;

const PAY_WORD: Readonly<Record<QuickPay, string>> = { sui: "SUI", usdc: "USDC" };

export function BoltIcon() {
  return <svg aria-hidden="true" className={styles.bolt} fill="currentColor" viewBox="0 0 24 24"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z" /></svg>;
}

/** The coin mark inside its bonding ring: the ring fills with the curve, gold from 90 %, whole once graduated. */
function RingMark({ coin, column, progressBps, size }: Readonly<{ coin: AppHomeCoin; column: AppHomeColumn; progressBps: number | null; size: 34 | 72 }>) {
  const ring = ringOf(progressBps, column);
  return <span className={styles.ringMark} data-size={size}>
    <svg aria-hidden="true" className={styles.ring} data-gold={ring.gold || undefined} data-column={column} viewBox="0 0 48 48">
      <circle className={styles.ringTrack} cx="24" cy="24" pathLength={100} r="22.5" />
      <circle className={styles.ringFill} cx="24" cy="24" pathLength={100} r="22.5" strokeDasharray={`${ring.fill} 100`} />
    </svg>
    <PresaleMark coinType={coin.coin_type} presaleId={homeCoinKey(coin)} size={size} src={coin.icon_url} />
    {column === "graduated" ? null : <span className="sr-only">{Math.floor(ring.fill)}% bonded</span>}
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

function Change({ bps }: Readonly<{ bps: number | null }>) {
  if (bps === null) return <span className={clsx("num", styles.change)}>{NO_VALUE}</span>;
  return <span className={clsx("num", styles.change, bps > 0 && styles.up, bps < 0 && styles.down)} data-slot="coin-change">
    {bps === 0 ? "0%" : signPct(bps / 100)}
  </span>;
}

/** ⚡: opens Buy with the coin chosen and, on a curve paid in its own quote, the amount filled in; nothing signs here. */
function QuickBuyButton({ coin, nowMs, quick, trading, card = false }: Readonly<{ coin: AppHomeCoin; nowMs: number; quick: QuickBuy; trading: boolean; card?: boolean }>) {
  const run = useShellActions();
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const prefill = route === "curve" && coin.quote.symbol.toLowerCase() === quick.pay;
  const onClick = () => {
    const action = encodeTradeAction({ side: "buy", coin: tradeCoinOf(home, route), ...(prefill ? { amount: quick.amount } : {}) });
    if (!run("openTrade", action)) window.location.assign(homeCoinHref(coin) ?? coinPagePath(coin.coin_type));
  };
  return <Button aria-haspopup="dialog" aria-label={`Buy ${coin.symbol}, ${quick.amount} ${PAY_WORD[quick.pay]}`} className={clsx(styles.quick, card && styles.quickCard)} onClick={onClick} size="sm" variant="primary">
    <BoltIcon /><span className="num">{quick.amount}</span>
  </Button>;
}

function sparkPoints(coin: AppHomeCoin) {
  return coin.spark.map(([at, price]) => [at, Number(price)] as const);
}

/** A New coin's age, ticking each second so a fresh launch visibly counts up. */
function Age({ launchedMs, nowMs: pageNowMs }: Readonly<{ launchedMs: number; nowMs: number }>) {
  const nowMs = Math.max(useNow(pageNowMs), pageNowMs);
  return <span className="num"><span className="sr-only">Age </span>{bxAgo(launchedMs, nowMs)}</span>;
}

/** A two-line row: ring, ticker and marks over links, age and holders; market cap over its change on the right. A coin's tiny price is not shown: its market cap says the same thing readably. */
export function AppHomeRow({ coin, column, figures, hot, solid, nowMs, quick, trading }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  return <li className={styles.row} data-column={column}>
    <RingMark coin={coin} column={column} progressBps={figures.progressBps} size={34} />
    <span className={styles.main}>
      <span className={styles.line1}>
        <Link className={clsx(styles.ticker, styles.stretch)} href={href} prefetch={false}>{coin.symbol}</Link>
        {coin.verified_team ? <CoinVerifiedMark /> : null}
        {hot ? <span className={styles.hot}>HOT</span> : null}
      </span>
      <span className={styles.line2}>
        <Links coin={coin} />
        {column === "new" && coin.launched_ms !== null ? <Age launchedMs={coin.launched_ms} nowMs={nowMs} /> : null}
        {figures.holders === null ? null : <span className={clsx("num", styles.holders)}>{figures.holders.toLocaleString("en-US")}<span className="sr-only"> holders</span><PeopleIcon className={styles.linkIcon} /></span>}
        <SolidActivity limitRestarts cue={solid} />
      </span>
    </span>
    {column === "graduated" ? <Sparkline className={styles.spark} height={28} points={sparkPoints(coin)} width={48} /> : null}
    <span className={styles.figures}>
      <MarketCap figures={figures} />
      <Change bps={figures.changeBps} />
    </span>
    <QuickBuyButton coin={coin} nowMs={nowMs} quick={quick} trading={trading} />
  </li>;
}

/** The grid's card: the mark large in its ring, the ticker, market cap and change, and ⚡. */
export function AppHomeCard({ coin, column, figures, hot, solid, nowMs, quick, trading }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  return <li className={styles.card} data-column={column}>
    <RingMark coin={coin} column={column} progressBps={figures.progressBps} size={72} />
    <span className={styles.line1}>
      <Link className={clsx(styles.ticker, styles.stretch)} href={href} prefetch={false}>{coin.symbol}</Link>
      {coin.verified_team ? <CoinVerifiedMark /> : null}
      {hot ? <span className={styles.hot}>HOT</span> : null}
    </span>
    <span className={styles.cardFigures}>
      <MarketCap figures={figures} />
      <Change bps={figures.changeBps} />
    </span>
    <SolidActivity limitRestarts cue={solid} />
    <QuickBuyButton card coin={coin} nowMs={nowMs} quick={quick} trading={trading} />
  </li>;
}
