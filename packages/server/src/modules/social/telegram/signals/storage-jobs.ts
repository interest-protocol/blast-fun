import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { autocommitRead, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { eventSchema, MARKET_FRESH_MS, waitsForPrice } from "./schema.ts";
import {
  CURRENT,
  LINK,
  LISTENING,
  MEMBER,
  RULE,
  UUID,
  type grants,
  type Social,
} from "./storage-grants.ts";
import type { MarketEvent, SignalJob, SignalStore } from "./types.ts";

type Jobs = Pick<SignalStore, "enqueue" | "claim" | "current" | "defer" | "finish">;
const JOB_COLUMNS = "(grant_id, rule_id, match_key, event, reason, tick, due_at)";
const NOTIFY = "r.body #>> '{action,kind}' = 'notify'";
// Both statements run after acquiring the grant lock. Use one database
// timestamp for the receipt and scheduling decision, even at the boundary.
const FRESH_EVENT = `abs(extract(epoch FROM statement_timestamp()) * 1000 - ($5::jsonb->>'at')::bigint) <= ${MARKET_FRESH_MS}`;
const EXPIRED_START = `j.tick = 1 AND j.event IS NOT NULL AND NOT (${NOTIFY})
  AND (r.body #>> '{action,count}')::integer > 1
  AND abs(extract(epoch FROM statement_timestamp()) * 1000 - (j.event->>'at')::bigint) > ${MARKET_FRESH_MS}`;
// A due paper tick outranks any notification in the same chat, except
// one already being delivered. Future ticks never block current alerts.
const READY = `FROM social_telegram_signal_jobs q
  JOIN social_telegram_signal_rules r ON r.id = q.rule_id
  JOIN social_telegram_links l ON l.grant_id = q.grant_id
  WHERE l.bot_id = $1 AND r.state = 'active' AND q.finished_at IS NULL
    AND q.due_at <= statement_timestamp() AND (q.lease_until IS NULL OR q.lease_until <= statement_timestamp())
    AND NOT EXISTS (
      SELECT 1 FROM social_telegram_signal_jobs prior
      JOIN social_telegram_signal_rules active ON active.id = prior.rule_id
      WHERE prior.grant_id = q.grant_id AND prior.finished_at IS NULL AND active.state = 'active'
        AND (prior.lease_until > statement_timestamp() OR
          (prior.due_at <= statement_timestamp()
            AND (active.body #>> '{action,kind}' = 'notify', prior.due_at, prior.id)
              < (${NOTIFY}, q.due_at, q.id)))
    ) AND ${MEMBER}`;
const LEASE = `j.grant_id = l.grant_id AND j.rule_id = r.id AND r.grant_id = l.grant_id
  AND ${CURRENT} AND r.state = 'active' AND j.id = $6 AND j.lease_id = $7
  AND j.lease_until > clock_timestamp() AND j.finished_at IS NULL
  AND (${RULE}) = $8::jsonb AND j.tick = $9 AND j.event IS NOT DISTINCT FROM $10::jsonb`;

export async function schedule(
  db: Social,
  grantId: string,
  ruleId: string,
  event: MarketEvent | null,
  reason: string,
  tick: number,
  minutes: number,
) {
  await db.write(
    "social_telegram_signal_jobs",
    `
    INSERT INTO social_telegram_signal_jobs ${JOB_COLUMNS}
    VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp() + make_interval(mins => $7))`,
    [grantId, ruleId, "tick:" + tick, event, reason, tick, minutes],
  );
}

export function jobs(pool: Pool, grant: ReturnType<typeof grants>): Jobs {
  const values = (job: SignalJob) => [
    ...grant.keys(job.link),
    job.id,
    job.leaseId,
    job.rule,
    job.tick,
    job.event,
  ];
  const valid = (job: SignalJob) => UUID.test(job.id) && !!job.leaseId && UUID.test(job.leaseId);
  return {
    async enqueue({ link, rule }, input, key, reason) {
      const parsed = eventSchema.safeParse(input);
      if (
        !parsed.success ||
        !key ||
        key.length > 4096 ||
        !reason.trim() ||
        reason.length > 1024 ||
        !UUID.test(rule.id) ||
        rule.state !== "active"
      )
        return false;
      const event = parsed.data;
      if (
        event.at < rule.createdAt ||
        !rule.scope.venues.includes(event.venue) ||
        (rule.scope.launchId && event.launchId !== rule.scope.launchId) ||
        (rule.scope.symbol && event.symbol !== rule.scope.symbol)
      )
        return false;
      const match =
        rule.action.kind === "notify"
          ? createHash("sha256").update(key).digest("hex")
          : "event:" + event.id;
      return grant.locked(link, false, async (db) => {
        // The previous market scan may predate a pause and resume. Match
        // the entire approved version, including its new activation time.
        const result = await db.write(
          "social_telegram_signal_jobs",
          `
          INSERT INTO social_telegram_signal_jobs ${JOB_COLUMNS}
          SELECT r.grant_id, r.id, $4, $5::jsonb, $6, 1, clock_timestamp()
          FROM social_telegram_signal_rules r
          WHERE r.grant_id = $1 AND r.id = $2 AND (${RULE}) = $3::jsonb AND ${LISTENING}
            AND (${NOTIFY} OR ${FRESH_EVENT})
            AND (${NOTIFY} OR NOT EXISTS (
              SELECT 1 FROM social_telegram_signal_jobs prior
              WHERE prior.rule_id = r.id
                AND (prior.event->>'checkpoint')::bigint >= ($5::jsonb->>'checkpoint')::bigint
            ))
            AND (SELECT count(*) FROM social_telegram_signal_jobs pending
              JOIN social_telegram_signal_rules owner ON owner.id = pending.rule_id
              WHERE pending.grant_id = $1 AND pending.finished_at IS NULL
                AND (owner.body #>> '{action,kind}' = 'notify') = (${NOTIFY})
            ) < CASE WHEN ${NOTIFY} THEN 50 ELSE 10 END
          ON CONFLICT (rule_id, match_key) DO NOTHING`,
          [link.grantId, rule.id, rule, match, event, reason],
        );
        return result.rowCount === 1;
      });
    },

    async claim(limit) {
      if (!Number.isSafeInteger(limit) || limit < 1) return [];
      // Recheck priorities after locking the grant. A paper tick might have
      // arrived or another worker might have claimed an alert during the scan.
      return withTransaction(pool, async (tx) => {
        const db = tx.forModule("social");
        const candidates = await db.read<{ id: string }>(
          `
          SELECT q.id ${READY}
          ORDER BY q.due_at, q.id LIMIT $2 FOR UPDATE OF l SKIP LOCKED`,
          [grant.botId, Math.min(100, limit)],
        );
        if (!candidates.rowCount) return [];
        const result = await db.write<SignalJob>(
          "social_telegram_signal_jobs",
          `
        UPDATE social_telegram_signal_jobs AS j
        SET lease_id = gen_random_uuid(), lease_until = clock_timestamp() + interval '60 seconds'
        FROM (
          SELECT q.id, ${LINK} AS link, ${RULE} AS rule
          ${READY} AND q.id = ANY($2::uuid[])
        ) due WHERE j.id = due.id
        RETURNING j.id, j.lease_id AS "leaseId", due.link, due.rule, j.event, j.reason, j.tick,
          floor(extract(epoch FROM j.due_at) * 1000)::float8 AS "dueAt"`,
          [grant.botId, candidates.rows.map((row) => row.id)],
        );
        return result.rows;
      });
    },

    async current(job) {
      if (!valid(job)) return false;
      const result = await autocommitRead(
        pool,
        "social",
        `
        SELECT 1 FROM social_telegram_signal_jobs j, social_telegram_signal_rules r, social_telegram_links l
        WHERE ${LEASE}`,
        values(job),
      );
      return result.rowCount === 1;
    },

    // Leave the same match and tick pending. Invalidate this worker's
    // lease instead of recording a receipt or starting the next interval.
    async defer(job) {
      if (!valid(job)) return false;
      return grant.locked(job.link, false, async (db) => {
        const deferred = await db.write(
          "social_telegram_signal_jobs",
          `
          UPDATE social_telegram_signal_jobs AS j
          SET due_at = clock_timestamp() + interval '5 seconds', lease_id = NULL, lease_until = NULL
          FROM social_telegram_signal_rules r, social_telegram_links l
          WHERE ${LEASE}`,
          values(job),
        );
        return deferred.rowCount === 1;
      });
    },

    // Commit the sole permission to deliver before any external send. A
    // worker retry may recover an expired lease, never a finished message.
    async finish(job, result, waitForMatch = false) {
      if (!valid(job) || !result.trim() || result.length > 4096) return false;
      const { action } = job.rule;
      if (waitForMatch && (!job.event || job.tick !== 1 || !waitsForPrice(job.rule))) return false;
      return grant.locked(job.link, false, async (db) => {
        const finished = await db.write<{ reason: string; expired: boolean }>(
          "social_telegram_signal_jobs",
          `
          UPDATE social_telegram_signal_jobs AS j
          SET result = CASE WHEN ${EXPIRED_START} THEN 'Skipped · signal expired before schedule start' ELSE $11 END,
              finished_at = clock_timestamp(), lease_id = NULL, lease_until = NULL
          FROM social_telegram_signal_rules r, social_telegram_links l
          WHERE ${LEASE} RETURNING j.reason, (${EXPIRED_START}) AS expired`,
          [...values(job), result],
        );
        // A newly expired first signal cannot authorize later DCA ticks.
        // Keep listening for a fresh match and suppress the stale receipt.
        if (!finished.rowCount || finished.rows[0].expired) return false;
        // A missed price records the attempt but consumes no simulated fill.
        // Enqueue will require a new event from a strictly later checkpoint.
        if (waitForMatch) return true;
        if (action.kind !== "notify") {
          if (job.tick < action.count) {
            await schedule(
              db,
              job.link.grantId,
              job.rule.id,
              job.event,
              finished.rows[0].reason,
              job.tick + 1,
              action.intervalMinutes,
            );
          } else {
            await db.write(
              "social_telegram_signal_rules",
              `
              UPDATE social_telegram_signal_rules SET state = 'complete' WHERE id = $1 AND grant_id = $2`,
              [job.rule.id, job.link.grantId],
            );
          }
        }
        return true;
      });
    },
  };
}
