import { z } from "zod";

const endpoint =
  "https://blast-backend-api-oqy1.onrender.com/api/internal/analytics/overview";
const dayMs = 86_400_000;
const date = z.iso.date();
const atoms = z.string().regex(/^(0|[1-9][0-9]{0,80})$/);
const revenueAsset = z
  .string()
  .regex(/^sui:0x[0-9a-f]{1,64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/);
const coin = z
  .string()
  .regex(/^0x[0-9a-f]{1,64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/);
const volume = z.array(
  z.object({ quote_coin_type: coin, amount_atomic: atoms }),
);
const revenueAmounts = z.object({
  assets: z.record(revenueAsset, atoms.nullable()),
  asset_ranges: z
    .record(revenueAsset, z.object({ lower: atoms, upper: atoms }))
    .optional(),
});
const overview = z
  .object({
    through: date,
    trade_volume: z.object({
      scope: z.literal("canonical_mainnet_bonding_curves"),
      first_published_date: date.nullable(),
      published_days: z.number().int().min(0).max(10_000),
      total: volume,
      recent_days: z.array(z.object({ date, volume })).max(30),
    }),
    revenue: z
      .array(
        revenueAmounts.extend({
          days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
          published_days: z.number().int().min(0).max(30),
        }),
      )
      .length(3),
    latest_daily_revenue: revenueAmounts.extend({ date }).optional(),
    recorded_accounts: z
      .object({
        daily: z.int().nonnegative(),
        weekly: z.int().nonnegative(),
        monthly: z.int().nonnegative(),
        unique: z.int().nonnegative(),
      })
      .nullish(),
    trading_accounts: z
      .object({
        daily: z.int().nonnegative(),
        weekly: z.int().nonnegative(),
        monthly: z.int().nonnegative(),
        repeat_30d: z.int().nonnegative(),
      })
      .refine(
        ({ daily, weekly, monthly, repeat_30d }) =>
          daily <= weekly && weekly <= monthly && repeat_30d <= monthly,
      )
      .nullish(),
  })
  .refine(
    ({ revenue, latest_daily_revenue, through }) =>
      (!latest_daily_revenue || latest_daily_revenue.date < through) &&
      revenue.every(
        (period, index) =>
          period.days === [1, 7, 30][index] &&
          period.published_days <= period.days,
      ),
  );
type Overview = z.infer<typeof overview>;

const publicCoins = new Set([
  "0x2::sui::SUI",
  `0x${"0".repeat(63)}2::sui::SUI`,
  "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
  "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
]);

export function publicOverview({
  through,
  trade_volume,
  revenue,
  latest_daily_revenue,
  recorded_accounts,
  trading_accounts,
}: Overview) {
  const quoteVolume = (entries: typeof trade_volume.total) =>
    entries.filter(({ quote_coin_type }) => publicCoins.has(quote_coin_type));
  const quoteRevenue = <Amount>(entries: Record<string, Amount> = {}) =>
    Object.fromEntries(
      Object.entries(entries).filter(([token]) =>
        publicCoins.has(token.slice(4)),
      ),
    );
  const amounts = ({
    assets,
    asset_ranges,
  }: z.infer<typeof revenueAmounts>) => ({
    assets: quoteRevenue(assets),
    asset_ranges: asset_ranges && quoteRevenue(asset_ranges),
  });
  return {
    through,
    trade_volume: {
      ...trade_volume,
      total: quoteVolume(trade_volume.total),
      recent_days: trade_volume.recent_days.map(({ date, volume }) => ({
        date,
        volume: quoteVolume(volume),
      })),
    },
    revenue: revenue.map(({ days, published_days, ...period }) => ({
      days,
      published_days,
      ...amounts(period),
    })),
    latest_daily_revenue: latest_daily_revenue && {
      date: latest_daily_revenue.date,
      ...amounts(latest_daily_revenue),
    },
    recorded_accounts,
    trading_accounts,
  };
}

export function createOverviewReader(
  token: string,
  { fetcher = fetch, now = Date.now } = {},
) {
  if (token.length < 32 || token.length > 4096 || /\s/.test(token))
    throw new Error("Invalid analytics overview token");
  let cached: { report: Overview; until: number; day: number } | undefined;
  let pending: { day: number; report: Promise<Overview> } | undefined;

  async function load(day: number) {
    const signal = AbortSignal.timeout(4000);
    const response = await fetcher(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal,
    });
    if (!response.ok || response.redirected || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("Daily snapshot unavailable");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        signal.throwIfAborted();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 1_000_000) throw new Error("Daily snapshot too large");
        chunks.push(chunk.value);
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    const report = overview.parse(JSON.parse(Buffer.concat(chunks).toString()));
    const expected = new Date(day - dayMs).toISOString().slice(0, 10);
    if (report.through !== expected)
      throw new Error("Daily snapshot date mismatch");
    const ready =
      report.revenue[0]?.published_days === 1 &&
      report.trade_volume.recent_days[0]?.date === expected;
    const until = ready
      ? report.recorded_accounts === null || report.trading_accounts === null
        ? Math.min(day + dayMs, now() + 60 * 60_000)
        : day + dayMs
      : now() + 10 * 60_000;
    cached = { report, day, until };
    return report;
  }

  return async function readOverview(): Promise<Overview> {
    const at = now();
    const day = Math.floor(at / dayMs) * dayMs;
    if (cached?.day === day && cached.until > at) return cached.report;
    if (pending) {
      if (pending.day === day) return pending.report;
      return pending.report.then(readOverview, readOverview);
    }
    const report = load(day).finally(() => {
      pending = undefined;
    });
    pending = { day, report };
    return report;
  };
}
