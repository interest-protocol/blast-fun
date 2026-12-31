"use client";

import clsx from "clsx";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { memo, Suspense, use, useEffect, type ReactNode } from "react";
import { BuyModeWords } from "#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx";
import { buyModeSlots } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-slots.ts";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { sameCoin, writtenCoin } from "#web/components/blast-ui/blocks/home/same-coin.ts";
import { useRankLoop } from "#web/components/blast-ui/blocks/home/use-rank-loop.ts";
import { ListIcon } from "#web/components/blast-ui/Icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { followingColumn } from "./app-home-following.ts";
import { liveFigures, type LiveInputs } from "./app-home-model.ts";
import { CoinTrade, type DesktopListContext } from "./desktop/DesktopHomeLists.tsx";
import { homeCoinView, windowTrades, type HomeCoinView } from "./home-coin-view.ts";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { homeCoinKey } from "../coin-home/home-model.ts";
import type { AppHomeScreenProps } from "./AppHomeScreen.tsx";
import { useHomeSeeds } from "./use-home-seeds.ts";
import { topTenMove, useTopTen } from "./use-top-ten.ts";
import styles from "./AppHomeScreen.module.css";

// Chrome records the text paint even before hydration. On Dev, #home-timing
// exposes the buffered first paint for Top 10 without sending any telemetry.
/** The socket orders and prices these ten coins. The page behind them is read by itself, so it renews no other list on Home. */
const TOP_TEN_REFRESH_MS = 60_000;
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
  // Buy mode holds only the order, as the lists do: what a card says and trades stays live.
  const { page, pending, rows, shown, held, kept, promotionClock, hold, release } = useTopTen({ nowMs, live, trading, orderOnly: trades, refreshMs: TOP_TEN_REFRESH_MS });
  // Keep the slide for each rank mounted when live updates reorder coins.
  const { strip } = useRankLoop(useReducedMotion() || held, trades);
  return <nav aria-label="Top 10 trending coins" ref={shown.leaders.length ? strip : undefined} className={styles.rankViewport} data-layout-cut
    onPointerEnter={hold}
    onPointerLeave={(event) => {
      if (!event.currentTarget.matches(":focus-within")) release();
    }}
    onFocus={hold}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) release();
    }}>
      <div className={styles.rankStrip}>
        <PaidTrending until={shown.promoted} nowMs={promotionClock}>
          {shown.leaders.map(({ coin, rank }) => {
            const key = homeCoinKey(coin);
            // A card under the mouse holds what it says; the page it opens starts from the coin as it is now.
            const latest = rows.get(key) ?? coin;
            const opening = homeCoinView(latest, liveFigures(latest, { window: "24h", rank: page.rankMetrics.get(key) }), { column: followingColumn(latest), hot: false, nowMs });
            return <Leader key={rank} coin={coin} opening={opening} rank={rank} nowMs={shown.nowMs} metrics={shown.metrics.get(key)} wallet={ctx?.buyMode}>
              {ctx && trades && <CoinTrade ctx={ctx} row={coin} inactive={!rows.has(key)} />}
            </Leader>;
          })}
        </PaidTrending>
        {!kept && <RankingStatus page={page} pending={pending} />}
      </div>
  </nav>;
}

function RankingStatus({ page, pending }: { page: ReturnType<typeof useTopTen>["page"]; pending: boolean }) {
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

/** `opening`: what the coin page's frame shows at the press. `children`: what covers the card. `wallet`: the one that trades here while Blast mode is on. */
function Leader({ coin, opening, rank, nowMs, metrics, wallet, children }: { coin: AppHomeCoin; opening: HomeCoinView; rank: number; nowMs: number; metrics: LiveInputs["rank"]; wallet?: string | null; children?: ReactNode }) {
  const paid = usePaidCoin(homeCoinKey(coin));
  const figures = liveFigures(coin, { window: "24h", rank: metrics });
  const change = topTenMove(coin, figures, nowMs);
  const volume = figures.volume;
  const trades = windowTrades(coin, figures, "24h")?.total;
  const traded = wallet ? { wallet, coinType: coinKey(coin.coin_type) ?? coin.coin_type } : undefined;
  return <span className={styles.rankItem} data-rank={rank}>
    <LeaderCard key={homeCoinKey(coin)} opening={opening} rank={rank} symbol={coin.symbol} coinType={coin.coin_type} logo={coin.icon_url} change={change} volume={volume} trades={trades} traded={traded} />
    {paid && <PaidMark coin={coin.name} className={styles.rankPaid} />}
    {children}
  </span>;
}

/** What a card says. A live update draws only the cards whose words changed, as the lists do (`sameCoin`). */
const LeaderCard = memo(function LeaderCard({ opening, rank, symbol, coinType, logo, change, volume, trades, traded }: Readonly<{
  opening: HomeCoinView; rank: number; symbol: string; coinType: string; logo: string | null; change: ReturnType<typeof topTenMove>;
  volume: Readonly<{ text: string | null; label?: string }>; trades: number | null | undefined; traded: Readonly<{ wallet: string; coinType: string }> | undefined;
}>) {
  // A drag must not leave the link focused and pause autoplay after the pointer leaves.
  return <IntentLink onMouseDown={event => event.preventDefault()} destinationCoin={opening} href={opening.href}>
    <span {...cardTiming} className={styles.rankPlace}>#{rank}</span>
    <span className={clsx(styles.rankPicture, buyModeSlots.picture)}>
      <Tile size="sm" symbol={symbol} toneKey={coinType} src={logo} face decorative />
    </span>
    <span className={clsx(styles.rankInfo, buyModeSlots.lines)}>
      <span className={styles.rankName}>
        <b className={buyModeSlots.name} dir="auto"><Ticker bare symbol={symbol} /></b>
        {change && <Delta {...change} />}
      </span>
      <span className={styles.rankFacts}>
        {volume.text && <span aria-label={volume.label}>Vol {volume.text}</span>}
        {trades != null && trades > 0 && <span>{shortQty(trades)} {trades === 1 ? "trade" : "trades"}</span>}
      </span>
      <BuyModeWords coin={traded} />
    </span>
  </IntentLink>;
}, (before, after) => sameCoin({ ...before, opening: writtenCoin(before.opening) }, { ...after, opening: writtenCoin(after.opening) }));
