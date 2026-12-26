import type { Pool } from "pg";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { ruleSchema } from "./schema.ts";
import { CURRENT, grants, LINK, LISTENING, MEMBER, RULE, UUID } from "./storage-grants.ts";
import { jobs, schedule } from "./storage-jobs.ts";
import type { SavedRule, Scope, SignalStore, Subscription } from "./types.ts";

const LIVE_DRAFT = "r.effective_at > clock_timestamp() - interval '5 minutes'";
const SOURCES = "social_telegram_signal_rules r JOIN social_telegram_links l USING (grant_id)";
type RuleRow = { rule: SavedRule };

export function createSignalStore(pool: Pool, botId: string): SignalStore {
  const grant = grants(pool, botId);
  return {
    ...jobs(pool, grant),

    async draft(link, rule) {
      const parsed = ruleSchema.safeParse(rule);
      if (!parsed.success) return null;
      return grant.locked(link, null, async (db) => {
        await db.write(
          "social_telegram_signal_rules",
          `
          DELETE FROM social_telegram_signal_rules r
          WHERE r.grant_id = $1 AND r.state = 'draft' AND NOT (${LIVE_DRAFT})`,
          [link.grantId],
        );
        const saved = await db.write<RuleRow>(
          "social_telegram_signal_rules",
          `
          INSERT INTO social_telegram_signal_rules AS r (grant_id, body)
          SELECT $1::uuid, $2::jsonb
          WHERE (SELECT count(*) FROM social_telegram_signal_rules WHERE grant_id = $1 AND state = 'draft') < 5
          RETURNING ${RULE} AS rule`,
          [link.grantId, parsed.data],
        );
        return saved.rows[0]?.rule ?? null;
      });
    },

    async approve(link, id) {
      if (!UUID.test(id)) return null;
      return grant.locked(link, null, async (db) => {
        const saved = await db.write<RuleRow>(
          "social_telegram_signal_rules",
          `
          UPDATE social_telegram_signal_rules AS r SET state = 'active', effective_at = clock_timestamp()
          WHERE r.grant_id = $1 AND r.id = $2 AND r.state = 'draft' AND ${LIVE_DRAFT}
            AND (SELECT count(*) FROM social_telegram_signal_rules
              WHERE grant_id = $1 AND state IN ('active', 'paused')) < 10
            AND (r.body #>> '{condition,kind}' <> 'timer' OR
              (SELECT count(*) FROM social_telegram_signal_jobs WHERE grant_id = $1 AND finished_at IS NULL) < 60)
            AND NOT EXISTS (SELECT 1 FROM social_telegram_signal_rules other
              WHERE other.grant_id = $1 AND other.state IN ('active', 'paused') AND other.body = r.body)
          RETURNING ${RULE} AS rule`,
          [link.grantId, id],
        );
        const rule = saved.rows[0]?.rule;
        if (!rule) return null;
        if (rule.condition.kind === "timer") {
          await schedule(db, link.grantId, rule.id, null, "Scheduled paper action", 1, 0);
        }
        return rule;
      });
    },

    async cancelDraft(link, id) {
      if (!UUID.test(id)) return false;
      return grant.locked(link, false, async (db) => {
        const deleted = await db.write(
          "social_telegram_signal_rules",
          `
          DELETE FROM social_telegram_signal_rules r
          WHERE r.grant_id = $1 AND r.id = $2 AND r.state = 'draft' AND ${LIVE_DRAFT}`,
          [link.grantId, id],
        );
        return deleted.rowCount === 1;
      });
    },

    async pauseBuys(link) {
      return grant.locked(link, 0, async (db) => {
        const paused = await db.write<{ id: string }>(
          "social_telegram_signal_rules",
          `
          UPDATE social_telegram_signal_rules SET state = 'paused'
          WHERE grant_id = $1 AND state = 'active' AND body #>> '{action,kind}' = 'paperBuy'
          RETURNING id`,
          [link.grantId],
        );
        if (!paused.rowCount) return 0;
        await db.write(
          "social_telegram_signal_jobs",
          `
          UPDATE social_telegram_signal_jobs SET lease_id = NULL, lease_until = NULL
          WHERE grant_id = $1 AND rule_id = ANY($2::uuid[]) AND finished_at IS NULL`,
          [link.grantId, paused.rows.map((row) => row.id)],
        );
        return paused.rowCount;
      });
    },

    async get(link, id) {
      if (!UUID.test(id)) return null;
      const result = await autocommitRead<RuleRow>(
        pool,
        "social",
        `
        SELECT ${RULE} AS rule FROM ${SOURCES}
        WHERE ${CURRENT} AND r.id = $6 AND r.state <> 'cancelled'
          AND (r.state <> 'draft' OR ${LIVE_DRAFT})`,
        [...grant.keys(link), id],
      );
      return result.rows[0]?.rule ?? null;
    },

    async list(link) {
      const result = await autocommitRead<RuleRow>(
        pool,
        "social",
        `
        SELECT ${RULE} AS rule FROM ${SOURCES}
        WHERE ${CURRENT} AND r.state IN ('active','paused') ORDER BY r.effective_at DESC, r.id LIMIT 10`,
        grant.keys(link),
      );
      return result.rows.map((row) => row.rule);
    },

    async set(link, id, state) {
      if (!UUID.test(id)) return false;
      return grant.locked(link, false, async (db) => {
        const changed = await db.write<RuleRow>(
          "social_telegram_signal_rules",
          `
          UPDATE social_telegram_signal_rules AS r
          SET state = $3, effective_at = CASE WHEN $3 = 'active'
            THEN greatest(clock_timestamp(), r.effective_at + interval '1 millisecond') ELSE r.effective_at END
          WHERE r.grant_id = $1 AND r.id = $2 AND (
            ($3 = 'paused' AND r.state = 'active') OR ($3 = 'active' AND r.state = 'paused')
            OR ($3 = 'cancelled' AND r.state IN ('active','paused')))
          RETURNING ${RULE} AS rule`,
          [link.grantId, id, state],
        );
        const rule = changed.rows[0]?.rule;
        if (!rule) return false;
        // Suppress stale alerts. A paper plan keeps just its outstanding
        // tick and waits a fresh interval if it came due while paused.
        const discard = state === "cancelled" || rule.action.kind === "notify";
        const delay = rule.action.kind === "notify" ? 0 : rule.action.intervalMinutes;
        await db.write(
          "social_telegram_signal_jobs",
          `
          UPDATE social_telegram_signal_jobs SET lease_id = NULL, lease_until = NULL,
            finished_at = CASE WHEN $3 THEN clock_timestamp() END,
            due_at = CASE WHEN $4 AND due_at <= statement_timestamp()
              THEN clock_timestamp() + make_interval(mins => $5) ELSE due_at END
          WHERE grant_id = $1 AND rule_id = $2 AND finished_at IS NULL`,
          [link.grantId, id, discard, state === "active", delay],
        );
        return true;
      });
    },

    async activeScopes() {
      const found = await autocommitRead<{ scope: Scope }>(
        pool,
        "social",
        `
        SELECT DISTINCT r.body->'scope' AS scope FROM ${SOURCES}
        WHERE l.bot_id = $1 AND ${LISTENING} AND ${MEMBER}`,
        [botId],
      );
      return found.rows.map((row) => row.scope);
    },

    async subscriptions(venue, launchId) {
      const found = await autocommitRead<Subscription>(
        pool,
        "social",
        `
        SELECT ${RULE} AS rule, ${LINK} AS link FROM ${SOURCES}
        WHERE l.bot_id = $1 AND ${LISTENING} AND r.body @> $2::jsonb
          AND coalesce(r.body #>> '{scope,launchId}', $3) = $3 AND ${MEMBER}`,
        [botId, { scope: { venues: [venue] } }, launchId],
      );
      return found.rows;
    },

    async history(link) {
      const found = await autocommitRead<{ result: string }>(
        pool,
        "social",
        `
        SELECT j.result FROM social_telegram_signal_jobs j JOIN social_telegram_links l USING (grant_id)
        WHERE ${CURRENT} AND j.result IS NOT NULL
        ORDER BY j.finished_at DESC, j.id DESC LIMIT 10`,
        grant.keys(link),
      );
      return found.rows.map((row) => row.result);
    },
  };
}
