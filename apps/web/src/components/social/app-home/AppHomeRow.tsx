"use client";

import Link from "next/link";
import { useMemo, useRef } from "react";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { bxAgo, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/Icons.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { BondingRing } from "#web/components/blast-ui/blocks/coin/BondingRing.tsx";
import { CoinLinks } from "#web/components/blast-ui/blocks/coin/CoinLinks.tsx";
import * as CoinRow from "#web/components/blast-ui/blocks/coin/CoinRow.tsx";
import { HotPill } from "#web/components/blast-ui/blocks/coin/HotPill.tsx";
import { Change } from "#web/components/blast-ui/blocks/figure/Change.tsx";
import { Price } from "#web/components/blast-ui/blocks/figure/Price.tsx";
import { QuickBuyButton } from "#web/components/blast-ui/blocks/trade/QuickBuyButton.tsx";
import { SolidActivity, type SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { SparkPath } from "#web/components/charts/SparkPath.tsx";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";

import { encodeTradeAction } from "../coins/swap-model";
import { homeBuyRoute, homeCoinHref, homeCoinKey, tradeCoinOf } from "../coin-home/home-model";
import { usePriceTick } from "../coin-home/use-price-tick";
import { statKey, type Trail } from "./app-home-live";
import { changeText, LAUNCHES_WINDOW, quickBuyAction, ringOf, type LiveFigures, type QuickBuy, type QuickPay } from "./app-home-model";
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

/** Market cap; a change in its visible digits pulses once in its direction. */
function MarketCap({ figures }: Readonly<{ figures: LiveFigures }>) {
  const node = useRef<HTMLSpanElement>(null);
  const display = figures.marketCapUsd === null ? null : readableUsd(figures.marketCapUsd);
  usePriceTick(node, figures.marketCapUsd, display, figures.asOfMs);
  return <span className="num">
    <span className="sr-only">Market cap </span><span data-slot="coin-mcap" ref={node}>{display ?? NO_VALUE}</span>
  </span>;
}

/** The move over Launches' one window (24 h); the window is said, not shown, since the whole board shares it. */
function DayChange({ figures }: Readonly<{ figures: LiveFigures }>) {
  return <span>
    <Change bps={figures.changeBps} text={changeText(figures.changeBps)} />
    <span className="sr-only"> {LAUNCHES_WINDOW}</span>
  </span>;
}

/**
 * ⚡: opens Buy (a curve) or Swap (a graduated coin) with the coin chosen and the amount it spends
 * filled in, in the coin it pays with; nothing signs here. The pill always names that amount.
 */
function QuickBuy({ coin, nowMs, quick, trading }: Readonly<{ coin: AppHomeCoin; nowMs: number; quick: QuickBuy; trading: boolean }>) {
  const run = useShellActions();
  const home = coin as unknown as HomeCoin;
  const route = trading ? homeBuyRoute(home, nowMs) : null;
  if (route === null) return null;
  const { action, spend } = quickBuyAction(coin, route, tradeCoinOf(home, route), quick);
  const onClick = () => {
    if (!run("openTrade", encodeTradeAction(action))) window.location.assign(homeCoinHref(coin) ?? coinPagePath(coin.coin_type));
  };
  return <QuickBuyButton
    amount={spend?.amount ?? null} onClick={onClick}
    label={spend ? `Buy ${coin.symbol}, ${spend.amount} ${PAY_WORD[spend.pay]}` : `Buy ${coin.symbol}`}
    pay={spend ? { key: spend.pay, symbol: PAY_WORD[spend.pay] } : null}
  />;
}

/**
 * The read's price history, or the live trail when the read has none. The live price is the figure
 * beside it, not a tip per frame: the trail adds a point at most every `TRAIL_STEP_MS`.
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

/** Line one: the name (Graduated) or the ticker with its copy, then the coin's marks. */
function RowTitle({ coin, graduated, hot, href }: Readonly<{ coin: AppHomeCoin; graduated: boolean; hot: boolean; href: string }>) {
  return <CoinRow.Title>
    {graduated ? <CoinRow.Name href={href} variant="name">{coin.name}</CoinRow.Name> : <>
      <CoinRow.Name href={href}>{coin.symbol}</CoinRow.Name>
      <CoinRow.Copy label={`Copy ${coin.symbol} address`} value={coin.coin_type} />
    </>}
    {coin.verified_team ? <CoinVerifiedMark size="sm" /> : null}
    {hot ? <HotPill /> : null}
  </CoinRow.Title>;
}

/** Line two on a curve: the price, the age (New only) and the coin's links. */
function CurveFacts({ coin, column, figures, nowMs }: Readonly<{ coin: AppHomeCoin; column: AppHomeColumn; figures: LiveFigures; nowMs: number }>) {
  return <>
    {figures.priceUsd === null ? null : <Price text={readableUsdPrice(figures.priceUsd)} />}
    {column === "new" && coin.launched_ms !== null ? <Age launchedMs={coin.launched_ms} nowMs={nowMs} /> : null}
    <CoinLinks links={coin.links} symbol={coin.symbol} />
  </>;
}

/**
 * A lane's row. New and Graduating: the bonding ring, the ticker with copy and its marks over the
 * price, age (New), links and the latest trade; market cap over its 24 h change. Graduated: a quiet
 * full ring, the name over its ticker, the price line, then the same figures. ⚡ sits at the far
 * right on hover (always, on a phone), so the links stay pressable.
 */
export function AppHomeRow({ coin, column, figures, hot, solid, nowMs, quick, trading, glow, trail, observe }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  const spark = useSparkPoints(coin, trail);
  const ring = ringOf(figures.progressBps, column);
  const mark = { key: homeCoinKey(coin), iconUrl: coin.icon_url, coinType: coin.coin_type };
  const graduated = column === "graduated";
  return <CoinRow.Root data-column={column} data-glow={glow === null ? undefined : true} data-list-row={homeCoinKey(coin)} data-stat={statKey(coin.coin_type)} key={glow ?? 0} ref={observe}>
    {graduated ? <BondingRing coin={mark} done progress={null} size="sm" /> : <BondingRing coin={mark} progress={ring?.fill ?? null} />}
    <CoinRow.Main>
      <RowTitle coin={coin} graduated={graduated} hot={hot} href={href} />
      <CoinRow.Sub>
        {graduated ? <span>{coin.symbol}</span> : <CurveFacts coin={coin} column={column} figures={figures} nowMs={nowMs} />}
        <SolidActivity limitRestarts cue={solid} />
      </CoinRow.Sub>
    </CoinRow.Main>
    {graduated ? <SparkPath className={styles.spark} points={spark} /> : null}
    {unpriced(figures) ? null : <CoinRow.End>
      <MarketCap figures={figures} />
      <DayChange figures={figures} />
    </CoinRow.End>}
    <CoinRow.Action><QuickBuy coin={coin} nowMs={nowMs} quick={quick} trading={trading} /></CoinRow.Action>
  </CoinRow.Root>;
}

/** The grid's card: a square image with the price line over its lower third; the bonding bar; name with its marks; ticker; market cap and age; ⚡. */
export function AppHomeCard({ coin, column, figures, hot, solid, nowMs, quick, trading, glow, trail, observe }: RowProps) {
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  const ring = ringOf(figures.progressBps, column);
  const spark = useSparkPoints(coin, trail);
  const priced = !unpriced(figures);
  return <li className={styles.card} data-column={column} data-glow={glow === null ? undefined : true} data-list-row={homeCoinKey(coin)} data-stat={statKey(coin.coin_type)} key={glow ?? 0} ref={observe}>
    <span className={styles.cardArt}>
      <span aria-hidden="true" className={styles.cardImage}><CoinArtwork coinType={coin.coin_type} fallbackId={homeCoinKey(coin)} size={160} src={coin.icon_url} /></span>
      <SparkPath className={styles.cardSpark} points={spark} />
    </span>
    {/* The bar's fill rides on an SVG attribute: the page's CSP drops style attributes in server HTML. */}
    {ring ? <svg aria-hidden="true" className={styles.cardBar} data-gold={ring.gold || undefined} preserveAspectRatio="none" viewBox="0 0 100 1"><rect height="1" width={ring.fill} /></svg> : null}
    {ring ? <span className="sr-only">{Math.floor(ring.fill)}% bonded</span> : null}
    <span className={styles.cardTitle}>
      <Link className={styles.cardName} href={href} prefetch={false}>{coin.name}</Link>
      {coin.verified_team ? <CoinVerifiedMark size="sm" /> : null}
      {hot ? <HotPill /> : null}
    </span>
    <span className={styles.cardSub}><span className={styles.cardSymbol}>{coin.symbol}</span>{priced ? <DayChange figures={figures} /> : null}</span>
    <span className={styles.cardFigures}>
      {priced ? <MarketCap figures={figures} /> : null}
      {coin.launched_ms !== null ? <>{priced ? <span aria-hidden="true">·</span> : null}<Age launchedMs={coin.launched_ms} nowMs={nowMs} /></> : null}
    </span>
    <SolidActivity limitRestarts cue={solid} />
    <span className={styles.cardBuy}><QuickBuy coin={coin} nowMs={nowMs} quick={quick} trading={trading} /></span>
  </li>;
}
