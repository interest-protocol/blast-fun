"use client";

import clsx from "clsx";
import { useState, useRef, type Ref } from "react";
import { TopChoice } from "#web/components/blast-ui/blocks/home/Display.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { useTapeNames } from "../buy-alerts/tape-names.ts";
import { tickerTrade } from "./phone-home-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { ListIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { NextIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { readableUsd, tickerAmount } from "#web/lib/market-format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_MAX, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

type Rankings = Readonly<{ nowMs: number; trading: boolean; window: HomeTrendingWindow }>;
type Strip = Readonly<{ strip?: Ref<HTMLElement> }>;

export function HomeStrip({ tape, trades, ...ranking }: Rankings & Readonly<{ tape: boolean; trades: readonly HomeTickerTrade[] }>) {
  const strip = useRef<HTMLElement>(null);
  const step = (direction: number) => {
    const node = strip.current;
    if (node) node.scrollBy({ left: direction * node.clientWidth });
  };
  const list = tape ? "trades" : "rankings";
  return <div className={styles.rankings}>
    <div className={styles.rankHeader} data-trade-count={tape ? trades.length : undefined}>
      <TopChoice />
      <span>{tape ? "UTC" : "Trending · " + ranking.window}</span>
      {(!tape || trades.length > 2) && <>
        <IconButton aria-label={"Previous " + list} onClick={() => step(-1)}><PreviousIcon /></IconButton>
        <IconButton aria-label={"Next " + list} onClick={() => step(1)}><NextIcon /></IconButton>
      </>}
    </div>
    {tape ? <TradeTape strip={strip} trades={trades} /> : <HomeRankings strip={strip} {...ranking} />}
  </div>;
}

export function HomeRankings({ trading, window, nowMs, strip }: Rankings & Strip) {
  const page = useTrendingPage(window, "trending", HOME_PAGE_MAX, true, trading);
  // A rank-only entry has no launch identity yet. Never renumber the coins behind it.
  const pending = page.compact.length > 0;
  const leaders = pending ? [] : page.rows.filter(isLaunch).slice(0, 10);
  const latest = { leaders, promoted: page.promoted, ranks: page.sourceRanks, window };
  const [held, setHeld] = useState<typeof latest | null>(null);
  const shown = held?.window === window ? held : latest;
  const hold = () => {
    if (leaders.length) setHeld(shown);
  };
  return <nav aria-label="Top 10 trending coins" ref={strip} className={styles.rankStrip}
    onPointerEnter={hold}
    onPointerLeave={(event) => {
      if (!event.currentTarget.matches(":focus-within")) setHeld(null);
    }}
    onFocus={hold}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) setHeld(null);
    }}>
      <PaidTrending until={shown.promoted} nowMs={Math.max(nowMs, page.promotionClock)}>
        {shown.leaders.map((coin, i) => <Leader key={homeCoinKey(coin)} coin={coin}
          rank={shown.ranks?.get(homeCoinKey(coin)) ?? i + 1} />)}
      </PaidTrending>
      {shown === latest && (page.failed || (pending && page.retry) ? <KitButton variant="text" type="button"
        disabled={page.waiting || page.pending} onClick={() => void page.refetch()}>Retry Top 10</KitButton>
        : !leaders.length && (page.loading || pending
          ? <SkeletonRows className={styles.rankPending} rowClassName={styles.rankItem} count={5} label="Loading Top 10">
              <SkeletonText>#1</SkeletonText>
              <SkeletonBox className={styles.rankMark} />
              <span className={styles.rankInfo}>
                <b><SkeletonText>Ticker</SkeletonText></b>
                <span><SkeletonText>Net flow</SkeletonText><SkeletonText>Buyers</SkeletonText></span>
              </span>
            </SkeletonRows>
          : <span className={styles.rankEmpty} role="status"><ListIcon />No trending launches</span>))}
  </nav>;
}

function isLaunch(coin: AppHomeCoin) {
  return coin.launch_id != null || coin.presale_id != null || blastV1Coin(coin.coin_type) !== undefined;
}

function Leader({ coin, rank }: { coin: AppHomeCoin; rank: number }) {
  const paid = usePaidCoin(homeCoinKey(coin));
  const net = coin.trader_stats?.net_usd;
  const flow = net == null ? null : Number(net);
  return <span className={styles.rankItem}>
    <IntentLink href={homeCoinHref(coin) ?? coinPagePath(coin.coin_type)}>
      <span>#{rank}</span>
      <Tile size="sm" symbol={coin.symbol} toneKey={coin.coin_type} src={coin.icon_url} face decorative />
      <span className={styles.rankInfo}>
        <b dir="auto"><Ticker bare symbol={coin.symbol} /></b>
        <span>
          {flow !== null && <span className={flow === 0 ? undefined : flow < 0 ? styles.outflow : styles.inflow}>
            {flow < 0 ? "−" : flow > 0 ? "+" : ""}{readableUsd(Math.abs(flow).toFixed(2))} net
          </span>}
          <span>{shortQty(coin.activity.buyers)} {coin.activity.buyers === 1 ? "buyer" : "buyers"}</span>
        </span>
      </span>
    </IntentLink>
    {paid && <PaidMark />}
  </span>;
}

function tradeKey(trade: HomeTickerTrade) {
  return `${homeCoinKey(trade.coin)}:${trade.side}:${trade.id}`;
}

// When a focused fill ages out, Tab should continue inside the strip.
function retainTapeFocus(link: HTMLAnchorElement | null) {
  if (!link) return;
  return () => {
    if (link === document.activeElement) link.closest("nav")?.focus({ preventScroll: true });
  };
}

function TradeTape({ strip, trades }: Strip & Readonly<{ trades: readonly HomeTickerTrade[] }>) {
  const names = useTapeNames();
  const { rows, inactive, controls } = useRankHold(trades, tradeKey, "tape");
  return <nav aria-label="Recent trades" tabIndex={-1} ref={strip} className={clsx(styles.rankStrip, styles.tape)} {...controls}>
    {!rows.length && <span className={styles.rankEmpty} role="status"><ListIcon />No new trades</span>}
    {rows.map((row) => {
      const key = tradeKey(row);
      const trade = tickerTrade(row, names);
      if (!trade || inactive.has(key)) return <span key={key} className={styles.rankItem} inert />;
      const { who, verb, coin, amount, pay, details } = trade;
      const full = tickerAmount(amount, pay, "detail");
      const value = full.length <= 14 ? full : tickerAmount(amount, pay, "compact");
      const time = new Date(row.atMs).toISOString();
      const label = `${who.name} ${verb} ${coin.symbol} · ${full} · ${details}`;
      return <span className={styles.rankItem} key={key} data-list-row={key}>
        <IntentLink ref={retainTapeFocus} className={styles.trade} href={coin.href} destinationSymbol={coin.symbol} title={label} aria-label={label}>
          <Tile size="sm" symbol={coin.symbol} toneKey={coin.toneKey} src={coin.logo} face decorative />
          <span className={styles.tradeDetails}>
            <span><b dir="auto"><Ticker bare symbol={coin.symbol} /></b><time dateTime={time}>{time.slice(11, 19)}</time></span>
            <span><bdi>{who.name}</bdi><span className={row.side === "buy" ? styles.inflow : styles.outflow}>{verb} {value}</span></span>
          </span>
        </IntentLink>
      </span>;
    })}
  </nav>;
}
