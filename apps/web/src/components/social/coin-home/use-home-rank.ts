"use client";

import { useEffect, useMemo, useState } from "react";
import { isHomeRankStreamEnabled } from "#web/lib/site.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import type { HomeCoin, HomeCoinsPage, HomeQuery } from "@blast/core/web/contracts/home.ts";
import { homeRankKind, type HomeRankSnapshot, type HomeRankWindow } from "@blast/core/web/contracts/home-rank.ts";
import { rankedWithoutSlurs } from "#web/lib/clean-coins.ts";
import { homeCoinKey } from "./home-model";

export type HomeRankRow = HomeRankSnapshot["rows"][number];
export type RankIdentity = Pick<HomeCoin, "coin_type" | "presale_id" | "name" | "symbol" | "icon_url" | "lifecycle" | "venue">;
export type CompactCoin = RankIdentity & Readonly<{ rankOnly: true; metrics: HomeRankRow }>;
export type HomeListCoin = (HomeCoin & Readonly<{ metrics?: HomeRankRow }>) | CompactCoin;

export function isHomeRankQuery(query: HomeQuery): query is HomeQuery & Readonly<{ window: HomeRankWindow }> {
  return (query.window === "1h" || query.window === "24h") && query.sort === "trending" && query.stage === "all"
    && query.page === 1 && query.limit === 10 && query.presales === true && !query.ranked && query.cursor === null
    && query.age === "all" && query.minParticipants === 0 && !query.knownDeployer && !query.tradable;
}

/** The two lists can seat different paid coins. Keep the entire filtered
 * order if either list has placements, including rows outside the socket's
 * top ten. Matched rows still update their figures and retire stale routes. */
function filteredOrder(page: HomeCoinsPage, ranked: readonly HomeListCoin[], keepOrder: boolean): readonly HomeListCoin[] {
  if (!keepOrder && !page.coins.some(coin => coin.promoted_until_ms) && !ranked.some(coin => coin.metrics?.promoted_until_ms)) return ranked;
  const live = new Map(ranked.map(coin => [homeCoinKey(coin), coin]));
  return page.coins.map(coin => live.get(homeCoinKey(coin)) ?? coin);
}

/** Only ranking and its aggregates come from the snapshot. Price and trade routes still belong to the full read. */
export function projectHomeRank(page: HomeCoinsPage | undefined, snapshot: HomeRankSnapshot | null, mode: "live" | "filtered" | "daily") {
  // The socket ranks by volume. Overlay its metrics without changing the daily API order.
  const filtered = mode !== "live";
  // The publisher renews an unchanged rank without issuing a revision. HTTP's clock can advance independently.
  if (!snapshot) return null;
  // The v2 socket has no eligibility flag and reports the total before the HTTP filter.
  // Until the full page confirms a row, even a replayed rank cannot claim a filtered slot.
  if (filtered && (!page || (page.window !== "1h" && page.window !== "24h")
    || snapshot.kind !== homeRankKind(page.window) || snapshot.clock_ms < page.clock_ms)) return null;
  const byKey = new Map(page?.coins.map(coin => [homeCoinKey(coin), coin]));
  const listed = rankedWithoutSlurs(snapshot.rows);
  const rows = filtered ? listed.filter(row => byKey.get(row.key)?.coin_type === row.coin_type) : listed;
  // What the server can send, and what is left of it to show.
  const available = filtered && page ? page.total : snapshot.total;
  const total = filtered ? available : available - (snapshot.rows.length - listed.length);
  const coins: readonly HomeListCoin[] = rows.map(metrics => {
    const coin = byKey.get(metrics.key);
    if (coin && coin.coin_type === metrics.coin_type && coin.lifecycle === metrics.lifecycle && coin.venue === metrics.venue) return { ...coin, metrics };
    return {
      rankOnly: true, metrics, presale_id: metrics.key === metrics.coin_type ? null : metrics.key,
      coin_type: metrics.coin_type, symbol: metrics.symbol, name: metrics.name, icon_url: metrics.icon_url,
      lifecycle: metrics.lifecycle, venue: metrics.venue,
    };
  });
  return {
    coins: filtered && page ? filteredOrder(page, coins, mode === "daily") : coins,
    clockMs: snapshot.clock_ms, dexClockMs: snapshot.dex_clock_ms, marketCheckpoint: snapshot.market_checkpoint,
    available, total, pages: filtered && page ? page.pages : Math.max(1, Math.ceil(total / 10)),
  };
}

function rankMode(query: HomeQuery) {
  if (query.dailyGainers) return "daily";
  return query.communityOnly || query.hideZeroTrades ? "filtered" : "live";
}

export function useHomeRank(query: HomeQuery, trading: boolean, page: HomeCoinsPage | undefined) {
  const kind = isHomeRankQuery(query) ? homeRankKind(query.window) : null;
  const enabled = isHomeRankStreamEnabled() && trading && kind !== null;
  const [latest, setLatest] = useState<{ snapshot: HomeRankSnapshot; confirmed: boolean; motionVersion: number } | null>(null);
  if (!enabled && latest) setLatest(null);
  useEffect(() => {
    if (!enabled) return;
    const loseConfirmation = () => setLatest(previous => previous?.confirmed
      ? { ...previous, confirmed: false, motionVersion: previous.motionVersion + 1 } : previous);
    const stream = tabMarketStream()?.subscribe({
      pools: [], homeRank: true, expected: null,
      listener: {
        state: state => { if (state !== "live") loseConfirmation(); },
        homeRank: (snapshot, catchUp) => {
          if (snapshot.kind !== kind) {
            loseConfirmation();
            return;
          }
          setLatest(previous => {
            const sameWindow = previous?.snapshot.kind === kind;
            if (sameWindow && (previous.snapshot.revision > snapshot.revision || (previous.confirmed && previous.snapshot.revision === snapshot.revision))) return previous;
            const motionVersion = (previous?.motionVersion ?? 0) + (catchUp || !sameWindow || !previous?.confirmed ? 1 : 0);
            return { snapshot, confirmed: true, motionVersion };
          });
        },
      },
    });
    return () => stream?.stop();
  }, [enabled, kind]);
  const snapshot = enabled && latest?.snapshot.kind === kind ? latest.snapshot : null;
  const mode = rankMode(query);
  const available = useMemo(() => projectHomeRank(page, snapshot, mode), [page, snapshot, mode]);
  const projection = latest?.confirmed ? available : null;
  const retainedProjection = latest?.confirmed ? null : available;
  const metrics = enabled ? (projection ? "live" as const : "fallback" as const) : undefined;
  return { enabled, metrics, projection, retainedProjection, motionVersion: latest?.motionVersion ?? 0 };
}
