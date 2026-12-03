"use client";

import { useEffect, useMemo, useState } from "react";
import { isHomeRankStreamEnabled } from "#web/lib/site.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_WINDOW, type HomeCoin, type HomeCoinsPage, type HomeQuery } from "@blast/core/web/contracts/home.ts";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";
import { homeCoinKey } from "./home-model";

export type HomeRankRow = HomeRankSnapshot["rows"][number];
export type RankIdentity = Pick<HomeCoin, "coin_type" | "presale_id" | "name" | "symbol" | "icon_url" | "lifecycle" | "venue">;
export type CompactCoin = RankIdentity & Readonly<{ rankOnly: true; metrics: HomeRankRow }>;
export type HomeListCoin = (HomeCoin & Readonly<{ metrics?: HomeRankRow }>) | CompactCoin;

export function isHomeRankQuery(query: HomeQuery): boolean {
  return query.window === HOME_DEFAULT_WINDOW && query.sort === "relevant" && query.stage === "all"
    && query.page === 1 && query.limit === 10 && query.presales === true && !query.ranked && query.cursor === null
    && query.age === "all" && query.minParticipants === 0 && !query.knownDeployer && !query.tradable;
}

/** Only ranking and its aggregates come from the snapshot. Price and trade routes still belong to the full read. */
export function projectHomeRank(page: HomeCoinsPage | undefined, snapshot: HomeRankSnapshot | null) {
  // The publisher renews an unchanged rank without issuing a revision. HTTP's clock can advance independently.
  if (!snapshot) return null;
  const byKey = new Map(page?.coins.map(coin => [homeCoinKey(coin), coin]));
  const coins: readonly HomeListCoin[] = snapshot.rows.map(metrics => {
    const coin = byKey.get(metrics.key);
    if (coin && coin.coin_type === metrics.coin_type && coin.lifecycle === metrics.lifecycle && coin.venue === metrics.venue) return { ...coin, metrics };
    return {
      rankOnly: true, metrics, presale_id: metrics.key === metrics.coin_type ? null : metrics.key,
      coin_type: metrics.coin_type, symbol: metrics.symbol, name: metrics.name, icon_url: metrics.icon_url,
      lifecycle: metrics.lifecycle, venue: metrics.venue,
    };
  });
  return { coins, total: snapshot.total, pages: Math.max(1, Math.ceil(snapshot.total / 10)) };
}

export function useHomeRank(query: HomeQuery, trading: boolean, page: HomeCoinsPage | undefined) {
  const enabled = isHomeRankStreamEnabled() && trading && isHomeRankQuery(query);
  const [latest, setLatest] = useState<{ snapshot: HomeRankSnapshot; confirmed: boolean; motionVersion: number } | null>(null);
  if (!enabled && latest) setLatest(null);
  useEffect(() => {
    if (!enabled) return;
    const stream = tabMarketStream()?.subscribe({
      pools: [], homeRank: true, expected: null,
      listener: {
        state: state => {
          if (state !== "live") setLatest(previous => previous?.confirmed
            ? { ...previous, confirmed: false, motionVersion: previous.motionVersion + 1 } : previous);
        },
        homeRank: (snapshot, catchUp) => setLatest(previous => {
          if (previous && (previous.snapshot.revision > snapshot.revision || (previous.confirmed && previous.snapshot.revision === snapshot.revision))) return previous;
          const motionVersion = (previous?.motionVersion ?? 0) + (catchUp || !previous?.confirmed ? 1 : 0);
          return { snapshot, confirmed: true, motionVersion };
        }),
      },
    });
    return () => stream?.stop();
  }, [enabled]);
  const snapshot = latest?.confirmed ? latest.snapshot : null;
  useSharedRank(enabled ? snapshot : null);
  const projection = useMemo(() => projectHomeRank(page, enabled ? snapshot : null), [page, snapshot, enabled]);
  const metrics = enabled ? (projection ? "live" as const : "fallback" as const) : undefined;
  return { enabled, metrics, projection, motionVersion: latest?.motionVersion ?? 0 };
}

/**
 * Shares the rank rows the list draws while it ranks live, so a featured card's volume comes from the same row
 * (`useHomeMarketRows`). Gone as soon as the list stops ranking live, as the list's own Vol column falls back then.
 */
function useSharedRank(snapshot: HomeRankSnapshot | null) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!snapshot) return;
    // Nothing observes this entry, so the default gcTime would drop it on a quiet market while the list still ranks live.
    client.setQueryDefaults(queryKeys.home.rank, { gcTime: Infinity });
    client.setQueryData(queryKeys.home.rank, snapshot);
    return () => client.removeQueries({ queryKey: queryKeys.home.rank, exact: true });
  }, [client, snapshot]);
}
