"use client";

import clsx from "clsx";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { Suspense, use, useEffect, useState, useRef, type PointerEvent, type Ref } from "react";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { ListIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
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
import type { AppHomeScreenProps } from "./AppHomeScreen.tsx";
import { useHomeSeeds } from "./use-home-seeds.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

// Chrome records the text paint even before hydration. On Dev, #home-timing
// exposes the buffered first paint for Top 10 without sending any telemetry.
const cardTiming = SITE_ORIGIN === "https://dev.blast.fun" ? { elementtiming: "home-card" } : {};

function observeHomePaint() {
  if (!("elementtiming" in cardTiming) || location.hash !== "#home-timing" ||
    !window.PerformanceObserver?.supportedEntryTypes.includes("element")) return;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!("identifier" in entry) || entry.identifier !== "home-card" ||
        !("element" in entry) || !(entry.element instanceof Element)) continue;
      const row = entry.element.closest("nav");
      if (!row?.isConnected) continue;
      row.dataset.firstCardMs = String(Math.round(entry.startTime));
      observer.disconnect();
      break;
    }
  });
  observer.observe({ type: "element", buffered: true });
  return () => observer.disconnect();
}

type Rankings = Readonly<{ nowMs: number; trading: boolean; live: boolean }>;
type Strip = Readonly<{ strip?: Ref<HTMLElement> }>;

/** Let the browser animate one card at a time, including the return to #1. */
function advance(node: HTMLElement | null) {
  if (!node || document.hidden || node.matches(":hover, :focus-within, [data-dragging]")) return;
  const [first, second] = node.children;
  if (!first || !second || node.scrollWidth <= node.clientWidth) return;
  const last = node.scrollLeft >= node.scrollWidth - node.clientWidth - 1;
  node.scrollTo({ left: last ? 0 : node.scrollLeft + second.getBoundingClientRect().left - first.getBoundingClientRect().left, behavior: "smooth" });
}

/** Native scrolling handles touch and trackpads. Capture a mouse only after
 * it moves so a click still lands on the link and a drag ends on the strip. */
function useStripDrag() {
  const start = useRef<{ id: number; x: number; left: number } | null>(null);
  function down(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0 || !event.isPrimary) return;
    if (event.target instanceof Element && event.target.closest("button")) return;
    event.preventDefault();
    start.current = { id: event.pointerId, x: event.clientX, left: event.currentTarget.scrollLeft };
  }
  function move(event: PointerEvent<HTMLElement>) {
    const origin = start.current;
    if (!origin || origin.id !== event.pointerId || !(event.buttons & 1)) return;
    const node = event.currentTarget;
    const delta = origin.x - event.clientX;
    if (!node.hasPointerCapture(origin.id)) {
      if (Math.abs(delta) < 5) return;
      node.setPointerCapture(origin.id);
      node.dataset.dragging = "";
    }
    node.scrollLeft = origin.left + delta;
  }
  function end(event: PointerEvent<HTMLElement>) {
    if (start.current?.id !== event.pointerId) return;
    start.current = null;
    delete event.currentTarget.dataset.dragging;
  }
  return { onPointerDown: down, onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end };
}

export function HomeStrip({ topSeed, ...ranking }: Rankings & Pick<AppHomeScreenProps, "topSeed">) {
  const strip = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  useEffect(observeHomePaint, []);
  useEffect(() => {
    if (reduced) return;
    const timer = window.setInterval(() => advance(strip.current), 4_000);
    return () => window.clearInterval(timer);
  }, [reduced]);
  return <div className={styles.rankings}>
    {topSeed ? <Suspense fallback={<div className={styles.rankStrip}>
      <noscript><meta httpEquiv="refresh" content="0;url=/?nojs=1" /></noscript>
      <StripSkeleton />
    </div>}>
      <SeededRankings topSeed={topSeed} strip={strip} {...ranking} />
    </Suspense> : <HomeRankings strip={strip} {...ranking} />}
  </div>;
}

function SeededRankings({ topSeed, ...ranking }: Rankings & Strip & Required<Pick<AppHomeScreenProps, "topSeed">>) {
  const seed = use(topSeed);
  const ready = useHomeSeeds(seed, ranking.nowMs, null, ranking.live);
  return <HomeRankings {...ranking} live={ranking.live && ready} />;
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
  const drag = useStripDrag();
  return <nav aria-label="Top 10 trending coins" ref={strip} className={styles.rankStrip}
    {...drag}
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

function StripSkeleton() {
  return <span role="status" aria-busy="true" aria-label="Loading Top 10" className={clsx("k-sk-list", styles.rankLoading)}>
    {Array.from({ length: 5 }, (_, i) => <span key={i} aria-hidden="true" className={clsx(styles.rankItem, styles.placeholder)}>
      <span className={clsx("k-sk", styles.place)} />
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
