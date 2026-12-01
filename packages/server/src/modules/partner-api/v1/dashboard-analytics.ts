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

const readSnapshot = createDailyAnalyticsReader((through) =>
  defillamaReportingReads(runtimeConfig().defillama).analyticsDays(
    through,
    true,
  ),
);

let accountCache:
  | {
      through: string;
      retryAt: number;
      read: ReturnType<typeof readRecordedAccounts>;
    }
  | undefined;

export async function readDashboardAnalytics() {
  const report = await readSnapshot();
  if (
    accountCache?.through !== report.through ||
    Date.now() >= accountCache.retryAt
  ) {
    const read = readRecordedAccounts(report.through).catch(() => null);
    const entry = { through: report.through, retryAt: Infinity, read };
    accountCache = entry;
    void read.then((counts) => {
      if (counts === null) entry.retryAt = Date.now() + 60 * 60_000;
    });
  }
  return { ...report, recorded_accounts: await accountCache.read };
}
