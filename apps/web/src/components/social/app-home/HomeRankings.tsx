"use client";

import clsx from "clsx";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { Suspense, use, useEffect, useState, type ReactNode } from "react";
import { BuyModePicture, BuyModeWords } from "#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx";
import { buyModeSlots } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-slots.ts";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { ListIcon } from "#web/components/blast-ui/Icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shorterPeriod } from "#web/lib/home-window.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { liveFigures, type LiveInputs } from "./app-home-model.ts";
import { CoinTrade, type DesktopListContext } from "./desktop/DesktopHomeLists.tsx";
import { windowMove } from "./desktop/trending-rows.ts";
import { changeView, windowTrades } from "./home-coin-view.ts";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import type { AppHomeScreenProps } from "./AppHomeScreen.tsx";
import { useRankLoop } from "./use-rank-loop.ts";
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

type Rankings = Readonly<{
  nowMs: number;
  trading: boolean;
  live: boolean;
  /** What a press on a card trades with while Buy mode is on. */
  ctx?: DesktopListContext;
}>;

export function HomeStrip({ topSeed, ...ranking }: Rankings & Pick<AppHomeScreenProps, "topSeed">) {
  useEffect(observeHomePaint, []);
  return <div className={styles.rankings}>
    {topSeed ? <Suspense fallback={<div className={styles.rankStrip}>
      <noscript><meta httpEquiv="refresh" content="0;url=/?nojs=1" /></noscript>
      <StripSkeleton />
    </div>}>
      <SeededRankings topSeed={topSeed} {...ranking} />
    </Suspense> : <HomeRankings {...ranking} />}
  </div>;
}

function SeededRankings({ topSeed, ...ranking }: Rankings & Required<Pick<AppHomeScreenProps, "topSeed">>) {
  const seed = use(topSeed);
  const ready = useHomeSeeds(seed, ranking.nowMs, null, ranking.live);
  return <HomeRankings {...ranking} live={ranking.live && ready} />;
}

function HomeRankings({ trading, nowMs, live, ctx }: Rankings) {
  const trades = typeof ctx?.buyMode === "string";
  // Preserve the daily ranking and paid placements from the API.
  const page = useTrendingPage("24h", "trending", HOME_PAGE_DEFAULT, live, trading);
  const pending = page.compact.length > 0;
  // Keep the slide for each rank mounted when live updates reorder coins.
  const leaders = pending ? [] : page.rows.slice(0, 10).map((coin, i) => ({ coin, rank: i + 1 }));
  // The clock too: a held move keeps the time it covers.
  const latest = { leaders, promoted: page.promoted, metrics: page.rankMetrics, nowMs, trades };
  const [held, setHeld] = useState<typeof latest | null>(null);
  // A pointer entering during loading holds the first populated order.
  const kept = held?.leaders.length ? held : null;
  if (held && !kept && leaders.length) setHeld(latest);
  const rows = new Map(page.rows.map((coin) => [homeCoinKey(coin), coin]));
  // Buy mode holds only the order, as the lists do: what a card says and trades stays live.
  const current = kept && { ...latest, leaders: kept.leaders.map(({ coin, rank }) => ({ coin: rows.get(homeCoinKey(coin)) ?? coin, rank })) };
  // The mode came on or went off under the mouse: hold what is on screen now.
  if (current && held?.trades !== trades) setHeld(current);
  const shown = (trades ? current : kept) ?? latest;
  const hold = () => setHeld(shown);
  const strip = useRankLoop(useReducedMotion() || held !== null, trades);
  return <nav aria-label="Top 10 trending coins" ref={shown.leaders.length ? strip : undefined} className={styles.rankViewport}
    onPointerEnter={hold}
    onPointerLeave={(event) => {
      if (!event.currentTarget.matches(":focus-within")) setHeld(null);
    }}
    onFocus={hold}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) setHeld(null);
    }}>
      <div className={styles.rankStrip}>
        <PaidTrending until={shown.promoted} nowMs={Math.max(nowMs, page.promotionClock)}>
          {shown.leaders.map(({ coin, rank }) => (
            <Leader key={rank} coin={coin} rank={rank} nowMs={shown.nowMs} metrics={shown.metrics.get(homeCoinKey(coin))} wallet={ctx?.buyMode}>
              {ctx && trades && <CoinTrade ctx={ctx} row={coin} inactive={!rows.has(homeCoinKey(coin))} />}
            </Leader>
          ))}
        </PaidTrending>
        {!kept && <RankingStatus page={page} pending={pending} />}
      </div>
  </nav>;
}

function RankingStatus({ page, pending }: { page: ReturnType<typeof useTrendingPage>; pending: boolean }) {
  if (page.failed || (pending && page.retry)) {
    return <KitButton variant="text" type="button" disabled={page.waiting || page.pending}
      onClick={() => void page.refetch()}>Retry Top 10</KitButton>;
  }
  if (!pending && page.rows.length) return null;
  if (page.loading || pending) return <StripSkeleton />;
  return <span className={styles.rankEmpty} role="status"><ListIcon />No trending coins</span>;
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

/** `children`: what covers the card. `wallet`: the one that trades here while Blast mode is on. */
function Leader({ coin, rank, nowMs, metrics, wallet, children }: { coin: AppHomeCoin; rank: number; nowMs: number; metrics: LiveInputs["rank"]; wallet?: string | null; children?: ReactNode }) {
  const paid = usePaidCoin(homeCoinKey(coin));
  const figures = liveFigures(coin, { window: "24h", rank: metrics });
  // The day's move leads this order (`dailyGainers`), so the card shows it beside the name.
  const change = changeView(windowMove(coin, figures, "24h", nowMs));
  const period = shorterPeriod(coin, "24h", nowMs);
  const volume = figures.volume;
  const trades = windowTrades(coin, figures, "24h")?.total;
  const traded = wallet ? { wallet, coinType: coinKey(coin.coin_type) ?? coin.coin_type } : undefined;
  return <span className={styles.rankItem} data-rank={rank}>
    {/* A drag must not leave the link focused and pause autoplay after the pointer leaves. */}
    <IntentLink key={homeCoinKey(coin)} onMouseDown={event => event.preventDefault()}
      href={homeCoinHref(coin) ?? coinPagePath(coin.coin_type)}>
      <span {...cardTiming} className={styles.rankPlace}>#{rank}</span>
      <span className={clsx(styles.rankPicture, buyModeSlots.picture)}>
        <Tile size="sm" symbol={coin.symbol} toneKey={coin.coin_type} src={coin.icon_url} face decorative />
        <BuyModePicture coin={traded} />
      </span>
      <span className={clsx(styles.rankInfo, buyModeSlots.lines)}>
        <span className={styles.rankName}>
          <b className={buyModeSlots.name} dir="auto"><Ticker bare symbol={coin.symbol} /></b>
          {change && <Delta dir={change.dir} period={period} text={change.text} />}
        </span>
        <span className={styles.rankFacts}>
          {volume.text && <span aria-label={volume.label}>Vol {volume.text}</span>}
          {trades != null && trades > 0 && <span>{shortQty(trades)} {trades === 1 ? "trade" : "trades"}</span>}
        </span>
        <BuyModeWords coin={traded} />
      </span>
    </IntentLink>
    {paid && <PaidMark coin={coin.name} className={styles.rankPaid} />}
    {children}
  </span>;
}
