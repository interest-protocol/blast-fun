import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_DAYS, PRICE_ALERT_REACHED_MAX, type PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";

type Social = ModuleTransaction<"social">;

/** One alert as stored. `level` keeps the exact digits. */
export type StoredAlert = PriceAlertPut & Readonly<{ alertId: string; armedMs: number; checkedMs: number; reachedMs: number | null; seen: boolean }>;

type AlertRow = PriceAlertPut & Readonly<{ alert_id: string; armed_ms: string; checked_ms: string; reached_ms: string | null; seen: boolean }>;

const COLUMNS = `alert_id::text, coin_type, unit, direction, trim_scale(level)::text AS level,
  armed_ms::text, checked_ms::text, reached_ms::text, seen_ms IS NOT NULL AS seen`;

function alertOf({ alert_id: alertId, armed_ms, checked_ms, reached_ms, ...row }: AlertRow): StoredAlert {
  return { ...row, alertId, armedMs: Number(armed_ms), checkedMs: Number(checked_ms), reachedMs: reached_ms === null ? null : Number(reached_ms) };
}

const reachedSince = (nowMs: number) => nowMs - PRICE_ALERT_REACHED_DAYS * 86_400_000;

/** Every waiting alert, and the newest reached ones. */
export async function readAlerts(db: ReadableDatabase, accountId: string, nowMs: number): Promise<StoredAlert[]> {
  const { rows } = await db.read<AlertRow>(
    `SELECT ${COLUMNS} FROM social_price_alerts WHERE account_id = $1 AND reached_ms IS NULL
     UNION ALL
     (SELECT ${COLUMNS} FROM social_price_alerts WHERE account_id = $1 AND reached_ms > $2
      ORDER BY social_price_alerts.reached_ms DESC, social_price_alerts.alert_id LIMIT ${PRICE_ALERT_REACHED_MAX})`,
    [accountId, reachedSince(nowMs)],
  );
  return rows.map(alertOf);
}

/**
 * Sets, moves or re-arms one alert, and answers it as stored. The account row is locked first, so one account's requests
 * count one at a time and the limit holds. The values it already has change nothing, reached or not: a repeated request
 * never restarts a check.
 */
export async function putAlert(social: Social, accountId: string, alertId: string, put: PriceAlertPut, nowMs: number): Promise<StoredAlert> {
  await lockSocialAccount(social, accountId);
  const held = (await social.read<{ mine: boolean; coin_type: string; same: boolean; waiting: boolean }>(
    `SELECT account_id = $2 AS mine, coin_type, unit = $3 AND direction = $4 AND level = $5::numeric AS same, reached_ms IS NULL AS waiting
     FROM social_price_alerts WHERE alert_id = $1`,
    [alertId, accountId, put.unit, put.direction, put.level],
  )).rows[0];
  if (held && !held.mine) throw new SocialRouteError("not_found");
  if (held && held.coin_type !== put.coin_type) throw new SocialRouteError("invalid_request");
  if (!held?.same) {
    if (!held?.waiting) {
      const { waiting } = (await social.read<{ waiting: number }>(
        "SELECT count(*)::int AS waiting FROM social_price_alerts WHERE account_id = $1 AND reached_ms IS NULL", [accountId])).rows[0]!;
      if (waiting >= PRICE_ALERT_LIMIT) throw new SocialRouteError("price_alert_limit");
    }
    await social.write("social_price_alerts",
      "DELETE FROM social_price_alerts WHERE account_id = $1 AND reached_ms <= $2 AND alert_id <> $3", [accountId, reachedSince(nowMs), alertId]);
    const written = await social.write("social_price_alerts",
      `INSERT INTO social_price_alerts AS a (alert_id, account_id, coin_type, unit, direction, level, armed_ms, checked_ms)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $7)
       ON CONFLICT (alert_id) DO UPDATE SET unit = EXCLUDED.unit, direction = EXCLUDED.direction, level = EXCLUDED.level,
         armed_ms = EXCLUDED.armed_ms, checked_ms = EXCLUDED.checked_ms, reached_ms = NULL, seen_ms = NULL
       WHERE a.account_id = EXCLUDED.account_id AND a.coin_type = EXCLUDED.coin_type`,
      [alertId, accountId, put.coin_type, put.unit, put.direction, put.level, nowMs]);
    // Another account stored this id between the read and the insert.
    if (!written.rowCount) throw new SocialRouteError("not_found");
  }
  const { rows } = await social.read<AlertRow>(`SELECT ${COLUMNS} FROM social_price_alerts WHERE alert_id = $1`, [alertId]);
  return alertOf(rows[0]!);
}

export async function removeAlert(social: Social, accountId: string, alertId: string): Promise<void> {
  await social.write("social_price_alerts", "DELETE FROM social_price_alerts WHERE alert_id = $1 AND account_id = $2", [alertId, accountId]);
}

export async function markAlertsSeen(social: Social, accountId: string, alertIds: readonly string[], nowMs: number): Promise<void> {
  await social.write("social_price_alerts",
    `UPDATE social_price_alerts SET seen_ms = $3
     WHERE account_id = $1 AND alert_id = ANY($2::uuid[]) AND reached_ms IS NOT NULL AND seen_ms IS NULL`,
    [accountId, alertIds, nowMs]);
}

export type CheckedAlert = Readonly<{ alert: StoredAlert; checkedMs: number; reachedMs: number | null }>;

/**
 * Saves how far alerts were checked, and which were reached. Answers the ids it saved: an alert that was moved, removed or
 * already reached meanwhile keeps what it has. Rows are locked in one order, so two tabs never wait on each other.
 */
export async function saveChecks(social: Social, accountId: string, checks: readonly CheckedAlert[]): Promise<ReadonlySet<string>> {
  const { rows } = await social.write<{ alert_id: string }>("social_price_alerts",
    `UPDATE social_price_alerts a SET checked_ms = greatest(a.checked_ms, held.checked_ms), reached_ms = held.reached_ms
     FROM (
       SELECT w.alert_id, c.checked_ms, c.reached_ms FROM social_price_alerts w
       JOIN unnest($2::uuid[], $3::bigint[], $4::bigint[], $5::bigint[]) AS c(alert_id, armed_ms, checked_ms, reached_ms) USING (alert_id, armed_ms)
       WHERE w.account_id = $1 AND w.reached_ms IS NULL ORDER BY w.alert_id FOR UPDATE OF w
     ) held
     WHERE a.alert_id = held.alert_id RETURNING a.alert_id::text`,
    [accountId, checks.map(({ alert }) => alert.alertId), checks.map(({ alert }) => alert.armedMs), checks.map(({ checkedMs }) => checkedMs), checks.map(({ reachedMs }) => reachedMs)]);
  return new Set(rows.map((row) => row.alert_id));
}
