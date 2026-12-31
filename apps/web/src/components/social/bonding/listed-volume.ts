import { useQuery } from "@tanstack/react-query";
import { candleBucketStart, readPoolCandles, type Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { sumUsd } from "#web/components/launchpad/chart/chart-live-model.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { newestAnswer } from "#web/lib/newest-answer.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

type PoolPage = Readonly<{
  timestampMs: number;
  candles: readonly Pick<Candle, "bucketStart" | "buys" | "sells" | "volumeUsd">[];
}>;
export const POOL_DAY_MAX_AGE = 10 * 60_000;

/** Use the last five-minute close both pools reached. A gap within a page is normal, a missing left edge is not. */
export function listedPoolDay(pages: readonly (PoolPage | null)[]) {
  if (!pages.length || pages.some(page => !page)) return null;
  const to = candleBucketStart("5m", Math.min(...pages.map(page => page!.timestampMs)));
  const from = to - 86_400_000;
  let usd: string | null = null;
  let partial = false;
  let buys = 0;
  let sells = 0;
  for (const page of pages) {
    if (!page?.candles[0] || page.candles[0].bucketStart > from) return null;
    for (const candle of page.candles) {
      if (candle.bucketStart < from || candle.bucketStart >= to) continue;
      buys += candle.buys;
      sells += candle.sells;
      if (candle.volumeUsd === null) partial = true;
      else usd = sumUsd(usd ?? "0", candle.volumeUsd);
    }
  }
  return buys + sells ? { to, usd, partial, buys, sells } : null;
}

type PoolDay = ReturnType<typeof listedPoolDay>;

async function poolDayPage(pool: VenuePoolKey, signal: AbortSignal): Promise<PoolPage | null> {
  // 288 completed buckets plus the open one and a spare when the two reads straddle a close.
  const read = await readIndexedPool("Pool volume unavailable", signal, market =>
    readPoolCandles(pool, { interval: "5m", limit: 290 }, market));
  if (read.status !== "fresh" || read.data.kind === "refused" || read.provenance.timestampMs === null) return null;
  return { timestampMs: read.provenance.timestampMs, candles: read.data.value.candles };
}

/** SUI has no Home aggregate. Never add pool figures to a coin-wide read or repeat a listed pool. */
export function useListedPoolDay(pools: readonly VenuePoolKey[], enabled: boolean) {
  const keys = [...new Set(pools)].sort();
  const now = useServingClock(enabled);
  const { data } = useQuery({
    queryKey: ["listed-pool-day", ...keys],
    enabled,
    queryFn: async ({ client, queryKey, signal }) => newestAnswer(client.getQueryData<PoolDay>(queryKey),
      listedPoolDay(await Promise.all(keys.map(pool => poolDayPage(pool, signal)))), day => day.to),
    ...indexedPoolPolling(4 * 60_000),
  }, useAppQueryClient());
  return enabled && data && now !== null && now - data.to <= POOL_DAY_MAX_AGE ? data : null;
}
