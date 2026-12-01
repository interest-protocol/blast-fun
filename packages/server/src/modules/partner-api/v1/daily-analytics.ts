import {
  DAY_SECONDS,
  DefillamaError,
} from "@blast/core/modules/defillama/contracts.ts";
import { defillamaReportingReads } from "@blast/core/modules/defillama/runtime.ts";
import type { AnalyticsDay } from "@blast/core/modules/defillama/store.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

const dayMs = DAY_SECONDS * 1000;
const publicationRetryMs = 10 * 60_000;
const failureRetryMs = 5_000;

export function summarizeDailyAnalytics(
  through: string,
  days: readonly AnalyticsDay[],
) {
  if (!days.length) throw new DefillamaError("not_published", 404);
  const end = Date.parse(`${through}T00:00:00Z`);
  const start = (count: number) =>
    new Date(end - (count - 1) * dayMs).toISOString().slice(0, 10);
  const total = new Map<string, bigint>();
  const volumeDays = days.filter(({ volume }) => volume !== null);
  for (const { volume } of volumeDays) {
    for (const { quote_coin_type, amount_atomic } of volume ?? []) {
      total.set(
        quote_coin_type,
        (total.get(quote_coin_type) ?? 0n) + BigInt(amount_atomic),
      );
    }
  }
  return {
    through,
    trade_volume: {
      scope: "canonical_mainnet_bonding_curves",
      first_published_date: volumeDays.at(-1)?.date ?? null,
      published_days: volumeDays.length,
      total: [...total].map(([quote_coin_type, amount]) => ({
        quote_coin_type,
        amount_atomic: amount.toString(),
      })),
      recent_days: volumeDays
        .filter(({ date }) => date >= start(30))
        .map(({ date, volume }) => ({ date, volume })),
    },
    revenue: [1, 7, 30].map((period) => {
      const from = start(period);
      const publications = days.filter(
        ({ date, revenue }) => date >= from && revenue !== null,
      );
      const assets = new Map<string, bigint | null>();
      for (const { revenue } of publications) {
        for (const amounts of Object.values(revenue ?? {})) {
          for (const [asset, amount] of Object.entries(amounts)) {
            const previous = assets.get(asset);
            assets.set(
              asset,
              amount === null || previous === null
                ? null
                : (previous ?? 0n) + BigInt(amount),
            );
          }
        }
      }
      return {
        days: period,
        published_days: publications.length,
        assets: Object.fromEntries(
          [...assets].map(([asset, amount]) => [
            asset,
            amount === null ? null : amount.toString(),
          ]),
        ),
      };
    }),
  };
}

export function createDailyAnalyticsReader(
  readDays: (through: string) => Promise<readonly AnalyticsDay[]>,
  now: () => number = Date.now,
) {
  let cached:
    | {
        day: string;
        until: number;
        read: Promise<ReturnType<typeof summarizeDailyAnalytics>>;
      }
    | undefined;

  return function dailyAnalytics() {
    const at = now();
    const through = new Date(at - dayMs).toISOString().slice(0, 10);
    if (cached?.day === through && at < cached.until) return cached.read;
    const read = Promise.resolve()
      .then(() => readDays(through))
      .then((days) => {
        const report = summarizeDailyAnalytics(through, days);
        if (
          cached?.read === read &&
          (!report.revenue[0]?.published_days ||
            report.trade_volume.recent_days[0]?.date !== through)
        ) {
          cached.until = now() + publicationRetryMs;
        }
        return report;
      })
      .catch((error: unknown) => {
        if (cached?.read === read) {
          const unpublished =
            error instanceof DefillamaError && error.code === "not_published";
          cached.until =
            now() + (unpublished ? publicationRetryMs : failureRetryMs);
        }
        throw error;
      });
    cached = { day: through, until: Infinity, read };
    return read;
  };
}

export const readDailyAnalytics = createDailyAnalyticsReader((through) =>
  defillamaReportingReads(runtimeConfig().defillama).analyticsDays(through),
);
