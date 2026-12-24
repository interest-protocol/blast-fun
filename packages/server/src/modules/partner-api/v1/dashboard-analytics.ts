import { liveCoinSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { DAY_SECONDS } from "@blast/core/modules/defillama/contracts.ts";
import { defillamaReportingReads } from "@blast/core/modules/defillama/runtime.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { createDailyAnalyticsReader } from "./daily-analytics.ts";

const dayMs = DAY_SECONDS * 1000;
const recordedAccountSql = `SELECT
    count(*) FILTER (WHERE active.latest >= $2::timestamptz)::text AS daily,
    count(*) FILTER (WHERE active.latest >= $3::timestamptz)::text AS weekly,
    count(active.latest)::text AS monthly,
    count(*)::text AS unique_total
  FROM public.social_accounts AS account
  LEFT JOIN (
    SELECT events.account_id, max(events.happened_at) AS latest
    FROM (
      SELECT account_id, created_at AS happened_at FROM public.social_accounts
        WHERE created_at >= $4 AND created_at < $1
      UNION ALL
      SELECT author_account_id, created_at FROM public.social_whys
        WHERE created_at >= $4 AND created_at < $1
      UNION ALL
      SELECT account_id, created_at FROM public.social_reactions
        WHERE created_at >= $4 AND created_at < $1
      UNION ALL
      SELECT follower_account_id, created_at FROM public.social_follows
        WHERE source = 'user' AND created_at >= $4 AND created_at < $1
      UNION ALL
      SELECT actor_account_id, to_timestamp(occurred_at_ms / 1000.0) FROM public.social_attributions
        WHERE voided_at IS NULL AND occurred_at_ms >= $5 AND occurred_at_ms < $6
    ) AS events
    GROUP BY events.account_id
  ) AS active USING (account_id)
  WHERE account.deleted_at IS NULL AND account.created_at < $1`;

type AccountCounts = {
  daily: string;
  weekly: string;
  monthly: string;
  unique_total: string;
};

const tradingAccountsSql = `SELECT
    counts.daily, counts.weekly, counts.monthly, counts.repeat_30d
  FROM chain_read_v1.watermark AS cut
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE latest >= $3::bigint)::text AS daily,
      count(*) FILTER (WHERE latest >= $4::bigint)::text AS weekly,
      count(*)::text AS monthly,
      count(*) FILTER (WHERE trading_days >= 2)::text AS repeat_30d
    FROM (
      SELECT max(trades.latest) AS latest, count(DISTINCT trades.day) AS trading_days
      FROM public.social_wallet_owners AS owner
      JOIN public.social_accounts AS account ON account.account_id = owner.account_id
      CROSS JOIN LATERAL (
        SELECT a.timestamp_ms / 86400000 AS day, max(a.timestamp_ms) AS latest
        FROM chain_read_v1.activity AS a
        WHERE a.actor = owner.address AND ${liveCoinSql("a.coin_type")}
          AND a.timestamp_ms >= greatest($5::bigint,
            ceil(extract(epoch FROM greatest(owner.linked_at, account.created_at)) * 1000)::bigint)
          AND a.timestamp_ms < $2::bigint
          AND a.checkpoint BETWEEN $1::bigint AND cut.market_checkpoint
          AND a.kind IN ('trade_buy','trade_sell') AND a.venue = 'blast_curve'
        GROUP BY 1
      ) AS trades
      WHERE account.deleted_at IS NULL AND account.created_at < to_timestamp($2::bigint / 1000.0)
      GROUP BY owner.account_id
    ) AS accounts
  ) AS counts
  WHERE cut.network = 'mainnet' AND cut.market_timestamp_ms >= $2::bigint`;

type TradingAccounts = Pick<AccountCounts, "daily" | "weekly" | "monthly"> & {
  repeat_30d: string;
};

assertChainReadThroughViews(tradingAccountsSql);

async function readTradingAccounts(through: string) {
  const firstCheckpoint = runtimeConfig().defillama?.profile.first_checkpoint;
  if (!firstCheckpoint) return null;
  const end = Date.parse(`${through}T00:00:00Z`) + dayMs;
  const counts = await withTransaction(
    replicaPool(),
    async (database) =>
      (
        await database.read<TradingAccounts>(tradingAccountsSql, [
          firstCheckpoint,
          end,
          end - dayMs,
          end - 7 * dayMs,
          end - 30 * dayMs,
        ])
      ).rows[0],
    {
      label: "analytics.trading_accounts",
      timeouts: { statementTimeoutMs: 2_500 },
      signal: AbortSignal.timeout(3_000),
    },
  );
  return counts
    ? {
        daily: Number(counts.daily),
        weekly: Number(counts.weekly),
        monthly: Number(counts.monthly),
        repeat_30d: Number(counts.repeat_30d),
      }
    : null;
}

async function readRecordedAccounts(through: string) {
  const end = Date.parse(`${through}T00:00:00Z`) + dayMs;
  const monthStart = end - 30 * dayMs;
  const counts = await withTransaction(
    replicaPool(),
    async (database) =>
      (
        await database.read<AccountCounts>(recordedAccountSql, [
          new Date(end),
          new Date(end - dayMs),
          new Date(end - 7 * dayMs),
          new Date(monthStart),
          monthStart,
          end,
        ])
      ).rows[0],
    {
      label: "analytics.recorded_accounts",
      timeouts: { statementTimeoutMs: 1_500 },
      signal: AbortSignal.timeout(2_500),
    },
  );
  return counts
    ? {
        daily: Number(counts.daily),
        weekly: Number(counts.weekly),
        monthly: Number(counts.monthly),
        unique: Number(counts.unique_total),
      }
    : null;
}

const readSnapshot = createDailyAnalyticsReader(
  (through) =>
    defillamaReportingReads(runtimeConfig().defillama).analyticsDays(
      through,
      true,
    ),
  Date.now,
  true,
);

let accountCache:
  | {
      through: string;
      retryAt: number;
      read: Promise<{
        recorded_accounts: Awaited<ReturnType<typeof readRecordedAccounts>>;
        trading_accounts: Awaited<ReturnType<typeof readTradingAccounts>>;
      }>;
    }
  | undefined;

export async function readDashboardAnalytics() {
  const report = await readSnapshot();
  if (
    accountCache?.through !== report.through ||
    Date.now() >= accountCache.retryAt
  ) {
    const read = Promise.all([
      readRecordedAccounts(report.through).catch(() => null),
      readTradingAccounts(report.through).catch(() => null),
    ]).then(([recorded_accounts, trading_accounts]) => ({
      recorded_accounts,
      trading_accounts,
    }));
    const entry = { through: report.through, retryAt: Infinity, read };
    accountCache = entry;
    void read.then(({ recorded_accounts, trading_accounts }) => {
      if (recorded_accounts === null || trading_accounts === null) {
        entry.retryAt = Date.now() + 60 * 60_000;
      }
    });
  }
  return { ...report, ...(await accountCache.read) };
}
