"use client";

import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { useOwnWallets } from "./use-own-wallets.ts";
import { BUY_SNAPSHOT_MS, latestBuys, readRecentBuys, RECENT_BUYS_PATH, snapshotBuyer, type RecentBuy } from "./recent-buys.ts";
import { useContext, useEffect, useState, useRef, type Ref } from "react";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { useTapeNames } from "../buy-alerts/tape-names.ts";
import { tickerTrade } from "./phone-home-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { ListIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { NextIcon, PauseIcon, PlayIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { tickerAmount } from "#web/lib/market-format.ts";
import { ago, shortQty } from "@blast/core/lib/format.ts";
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

// Chrome records the text paint even before hydration. On Dev, #home-timing
// exposes the buffered first paint on each row without sending any telemetry.
const cardTiming = SITE_ORIGIN === "https://dev.blast.fun" ? { elementtiming: "home-card" } : {};

function observeHomePaint() {
  if (!("elementtiming" in cardTiming) || location.hash !== "#home-timing" ||
    !window.PerformanceObserver?.supportedEntryTypes.includes("element")) return;
  const rows = new Set<Element>();
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!("identifier" in entry) || entry.identifier !== "home-card" ||
        !("element" in entry) || !(entry.element instanceof Element)) continue;
      const row = entry.element.closest("nav");
      if (!row || rows.has(row)) continue;
      rows.add(row);
      row.dataset.firstCardMs = String(Math.round(entry.startTime));
      if (rows.size === 2) observer.disconnect();
    }
  });
  observer.observe({ type: "element", buffered: true });
  return () => observer.disconnect();
}

type Rankings = Readonly<{ nowMs: number; trading: boolean; live: boolean }>;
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
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  useEffect(observeHomePaint, []);
  useEffect(() => {
    if (reduced || paused) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !strip.current?.matches(":hover, :focus-within")) advance(strip.current, 1);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [paused, reduced]);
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
    <RecentBuys trades={trades} live={ranking.live} nowMs={ranking.nowMs} />
  </div>;
}

function HomeRankings({ trading, nowMs, strip, live }: Rankings & Strip) {
  // Preserve the daily ranking and paid placements from the API.
  const page = useTrendingPage("24h", "trending", HOME_PAGE_DEFAULT, live, trading);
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
        : !leaders.length && (page.loading || pending ? <StripSkeleton /> : <span className={styles.rankEmpty} role="status"><ListIcon />No trending coins</span>))}
  </nav>;
}

function StripSkeleton({ buys = false }: { buys?: boolean }) {
  return <span role="status" aria-busy="true" aria-label={buys ? "Loading recent buys" : "Loading Top 10"} className={clsx("k-sk-list", styles.rankLoading)}>
    {Array.from({ length: 5 }, (_, i) => <span key={i} aria-hidden="true" className={clsx(styles.rankItem, styles.placeholder)}>
      {!buys && <span className={clsx("k-sk", styles.place)} />}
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
      <span {...cardTiming}>#{rank}</span>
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

function tradeKey(trade: RecentBuy) {
  return `${trade.coin.coin_type}:${trade.position ?? trade.id}`;
}

async function fetchRecentBuys({ signal }: { signal: AbortSignal }) {
  const response = await fetch(RECENT_BUYS_PATH, { signal });
  if (!response.ok) throw new Error("Recent buys unavailable");
  return readRecentBuys(await response.json());
}

// When a focused purchase ages out, Tab should continue inside the row.
function retainBuyFocus(link: HTMLAnchorElement | null) {
  if (!link) return;
  return () => {
    if (link === document.activeElement) link.closest("nav")?.focus({ preventScroll: true });
  };
}

function RecentBuys({ trades, live, nowMs }: Readonly<{ trades: readonly HomeTickerTrade[]; live: boolean; nowMs: number }>) {
  const strip = useRef<HTMLElement>(null);
  const own = useOwnWallets();
  const callsign = useContext(SocialAccountContext)?.account?.callsign;
  const read = useQuery({
    queryKey: queryKeys.home.recentBuys, queryFn: fetchRecentBuys, enabled: live,
    staleTime: BUY_SNAPSHOT_MS, retry: false,
  }, useAppQueryClient());
  const buys = latestBuys(trades, read.data?.buys ?? [], own, callsign);
  const { rows, inactive, controls } = useRankHold(buys, tradeKey, "buys");
  const step = (direction: 1 | -1) => {
    const node = strip.current;
    if (!node) return;
    // The next group of whole cards starts one gap beyond the visible page.
    const gap = Number.parseFloat(getComputedStyle(node).columnGap);
    node.scrollBy({ left: direction * (node.clientWidth + gap) });
  };
  return <div className={styles.stripRow}>
    <nav aria-label="Recent buys" tabIndex={-1} ref={strip} className={clsx(styles.rankStrip, styles.buys)} {...controls}>
      {!rows.length && (read.isError
        ? <KitButton variant="text" type="button" onClick={() => void read.refetch()}>Retry recent buys</KitButton>
        : read.isPending ? <StripSkeleton buys />
          : <span className={styles.rankEmpty} role="status"><ListIcon />No recent buys</span>)}
      {rows.map((row) => {
        const key = tradeKey(row);
        return inactive.has(key) ? <span key={key} className={styles.rankItem} inert />
          : <BuyCard key={key} row={row} nowMs={nowMs} />;
      })}
    </nav>
    <div className={styles.buyControls}>
      <span>Recent buys</span>
      {buys.length > 2 && <div className={styles.stripControls} data-trade-count={buys.length}>
        <IconButton size="sm" aria-label="Previous buys" onClick={() => step(-1)}><PreviousIcon /></IconButton>
        <IconButton size="sm" aria-label="Next buys" onClick={() => step(1)}><NextIcon /></IconButton>
      </div>}
    </div>
  </div>;
}

function BuyCard({ row, nowMs }: Readonly<{ row: RecentBuy; nowMs: number }>) {
  const names = useTapeNames();
  const trade = tickerTrade(row, names);
  if (!trade) return null;
  const { who, verb, coin, amount, pay, details } = trade;
  const buyer = (names.naming ? snapshotBuyer(row, nowMs) : undefined) ?? who.name;
  const full = tickerAmount(amount, pay, "detail");
  const value = full.length <= 14 ? full : tickerAmount(amount, pay, "compact");
  const time = new Date(row.atMs).toISOString();
  const label = `${buyer} ${verb} ${coin.symbol} · ${full} · ${details}`;
  return <span className={styles.rankItem} data-list-row={tradeKey(row)}>
    <IntentLink ref={retainBuyFocus} className={styles.trade} href={coin.href} destinationSymbol={coin.symbol} title={label} aria-label={label}>
      <Tile size="sm" symbol={coin.symbol} toneKey={coin.toneKey} src={coin.logo} face decorative />
      <span className={styles.tradeDetails}>
        <span><b dir="auto"><Ticker bare symbol={coin.symbol} /></b><time dateTime={time} title={details}>{ago(row.atMs, nowMs)}</time></span>
        <span><bdi>{buyer}</bdi><span {...cardTiming} className={styles.inflow}>{verb} {value}</span></span>
      </span>
    </IntentLink>
  </span>;
}
