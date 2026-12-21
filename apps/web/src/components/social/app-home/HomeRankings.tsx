"use client";

import clsx from "clsx";
import { useEffect, useState, useRef, type Ref } from "react";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { useTapeNames } from "../buy-alerts/tape-names.ts";
import { tickerTrade } from "./phone-home-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { NextIcon, PauseIcon, PlayIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { tickerAmount } from "#web/lib/market-format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { liveFigures, type LiveInputs } from "./app-home-model.ts";
import { windowTrades } from "./home-coin-view.ts";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

type Rankings = Readonly<{ nowMs: number; trading: boolean }>;
type Strip = Readonly<{ strip?: Ref<HTMLElement> }>;

/** Advance by one card. Wrap at either edge without duplicating interactive links. */
function advance(node: HTMLElement | null, direction: 1 | -1) {
  if (!node) return;
  const end = node.scrollWidth - node.clientWidth;
  const first = node.children[0], second = node.children[1];
  if (end <= 1 || !first || !second) return;
  if (direction === 1 && node.scrollLeft >= end - 1) node.scrollTo({ left: 0, behavior: "instant" });
  else if (direction === -1 && node.scrollLeft <= 1) node.scrollTo({ left: end, behavior: "instant" });
  else node.scrollBy({ left: direction * (second.getBoundingClientRect().left - first.getBoundingClientRect().left) });
}

export function HomeStrip({ trades, ...ranking }: Rankings & Readonly<{ trades: readonly HomeTickerTrade[] }>) {
  const strip = useRef<HTMLElement>(null);
  const tape = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (reduced || paused) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !strip.current?.matches(":hover, :focus-within")) advance(strip.current, 1);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [paused, reduced]);
  const stepTrades = (direction: 1 | -1) => {
    const node = tape.current;
    if (!node) return;
    // The next group of whole cards starts one gap beyond the visible page.
    const gap = Number.parseFloat(getComputedStyle(node).columnGap);
    node.scrollBy({ left: direction * (node.clientWidth + gap) });
  };
  return <div className={styles.rankings}>
    <div className={styles.stripRow}>
      <HomeRankings strip={strip} {...ranking} />
      <div className={styles.stripControls}>
        {!reduced && <IconButton aria-label={paused ? "Play rankings" : "Pause rankings"} onClick={() => setPaused(!paused)}>
          {paused ? <PlayIcon /> : <PauseIcon />}
        </IconButton>}
        <IconButton aria-label="Previous rankings" onClick={() => advance(strip.current, -1)}><PreviousIcon /></IconButton>
        <IconButton aria-label="Next rankings" onClick={() => advance(strip.current, 1)}><NextIcon /></IconButton>
      </div>
    </div>
    <div className={styles.stripRow}>
      <TradeTape strip={tape} trades={trades} />
      {trades.length > 2 && <div className={styles.stripControls} data-trade-count={trades.length}>
        <IconButton aria-label="Previous trades" onClick={() => stepTrades(-1)}><PreviousIcon /></IconButton>
        <IconButton aria-label="Next trades" onClick={() => stepTrades(1)}><NextIcon /></IconButton>
      </div>}
    </div>
  </div>;
}

export function HomeRankings({ trading, nowMs, strip }: Rankings & Strip) {
  // Preserve the daily ranking and paid placements from the API.
  const page = useTrendingPage("24h", "trending", HOME_PAGE_DEFAULT, true, trading);
  const pending = page.compact.length > 0;
  const leaders = pending ? [] : page.rows.slice(0, 10);
  const latest = { leaders, promoted: page.promoted, metrics: page.rankMetrics };
  const [held, setHeld] = useState<typeof latest | null>(null);
  // A pointer entering during loading holds the first populated order.
  const shown = held?.leaders.length ? held : latest;
  if (held && !held.leaders.length && leaders.length) setHeld(latest);
  const hold = () => setHeld(shown);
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
          rank={i + 1} metrics={shown.metrics.get(homeCoinKey(coin))} />)}
      </PaidTrending>
      {shown === latest && (page.failed || (pending && page.retry) ? <KitButton variant="text" type="button"
        disabled={page.waiting || page.pending} onClick={() => void page.refetch()}>Retry Top 10</KitButton>
        : !leaders.length && (page.loading || pending ? <StripSkeleton /> : <span role="status">No trending coins</span>))}
  </nav>;
}

function StripSkeleton({ tape = false }: { tape?: boolean }) {
  return <span role="status" aria-busy={!tape} aria-label={tape ? "Waiting for trades" : "Loading Top 10"} className={clsx("k-sk-list", styles.rankLoading)}>
    {Array.from({ length: 5 }, (_, i) => <span key={i} aria-hidden="true" className={clsx("k-sk-visual", styles.rankItem, styles.placeholder)}>
      {!tape && <span className={clsx("k-sk", styles.place)} />}
      <span className={clsx("k-sk", styles.logo)} />
      <span className={styles.lines}>
        <span className="k-sk" />
        <span className="k-sk" />
      </span>
    </span>)}
  </span>;
}

function Leader({ coin, rank, metrics }: { coin: AppHomeCoin; rank: number; metrics: LiveInputs["rank"] }) {
  const paid = usePaidCoin(homeCoinKey(coin));
  const figures = liveFigures(coin, { window: "24h", rank: metrics });
  const volume = figures.volume;
  const trades = windowTrades(coin, figures, "24h")?.total;
  return <span className={styles.rankItem}>
    <IntentLink href={homeCoinHref(coin) ?? coinPagePath(coin.coin_type)}>
      <span>#{rank}</span>
      <Tile size="sm" symbol={coin.symbol} toneKey={coin.coin_type} src={coin.icon_url} face decorative />
      <span className={styles.rankInfo}>
        <b dir="auto"><Ticker bare symbol={coin.symbol} /></b>
        <span>
          {volume.text && <span aria-label={volume.label}>Vol {volume.text}</span>}
          {trades != null && trades > 0 && <span>{shortQty(trades)} {trades === 1 ? "trade" : "trades"}</span>}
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
    {!rows.length && <StripSkeleton tape />}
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
            <span><b dir="auto"><Ticker bare symbol={coin.symbol} /></b><time dateTime={time} title={time.slice(11, 19) + " UTC"}>{time.slice(11, 19)}</time></span>
            <span><bdi>{who.name}</bdi><span className={row.side === "buy" ? styles.inflow : styles.outflow}>{verb} {value}</span></span>
          </span>
        </IntentLink>
      </span>;
    })}
  </nav>;
}
