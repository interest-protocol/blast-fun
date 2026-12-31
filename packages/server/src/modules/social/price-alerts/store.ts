import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_COIN_LIMIT, PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_DAYS, PRICE_ALERT_REACHED_MAX, type PriceAlertPut, type PriceAlertsSeen } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import type { Judged } from "./reach.ts";

type Social = ModuleTransaction<"social">;

/** One alert as stored. `level` keeps the exact digits. */
export type StoredAlert = PriceAlertPut & Readonly<{ alertId: string; coin_count: string; armedMs: number; checkedMs: number; reachedMs: number | null; tradesLost: boolean; seen: boolean }>;

type AlertRow = PriceAlertPut & Readonly<{ alert_id: string; coin_count: string; armed_ms: string; checked_ms: string; reached_ms: string | null; trades_lost: boolean; seen: boolean }>;

const COLUMNS = `alert_id::text, coin_type, unit, direction, trim_scale(level)::text AS level, trim_scale(coin_count)::text AS coin_count,
  armed_ms::text, checked_ms::text, reached_ms::text, trades_lost, seen_ms IS NOT NULL AS seen`;

function alertOf({ alert_id: alertId, armed_ms, checked_ms, reached_ms, trades_lost: tradesLost, ...row }: AlertRow): StoredAlert {
  return { ...row, alertId, tradesLost, armedMs: Number(armed_ms), checkedMs: Number(checked_ms), reachedMs: reached_ms === null ? null : Number(reached_ms) };
}

/** Before every id. */
const NIL_ID = "00000000-0000-0000-0000-000000000000";

const reachedSince = (nowMs: number) => nowMs - PRICE_ALERT_REACHED_DAYS * 86_400_000;

/** Reached alerts that are still listed: the ones no page has shown yet, however old, and the recent ones. $1 the account, $2 since when. */
const LISTED = `SELECT listed.alert_id FROM social_price_alerts listed
  WHERE listed.account_id = $1 AND listed.reached_ms IS NOT NULL AND (listed.seen_ms IS NULL OR listed.reached_ms > $2)
  ORDER BY listed.reached_ms DESC, listed.alert_id LIMIT ${PRICE_ALERT_REACHED_MAX}`;

/** Rows that one statement of the watch reads or writes. */
export const WATCH_ROWS = 1_000;

/** A coin that anyone's alert waits on, and how far the one that is furthest behind was checked. */
export type WaitingCoin = Readonly<{ coinType: string; oldestMs: number }>;

/** Every such coin, for the watch. */
export async function readWaitingCoins(db: ReadableDatabase): Promise<WaitingCoin[]> {
  const coins: WaitingCoin[] = [];
  for (;;) {
    const { rows } = await db.read<{ coin_type: string; oldest_ms: string }>(
      `SELECT coin_type, min(checked_ms)::text AS oldest_ms FROM social_price_alerts WHERE reached_ms IS NULL AND coin_type > $1 GROUP BY coin_type ORDER BY coin_type LIMIT ${WATCH_ROWS}`,
      [coins.at(-1)?.coinType ?? ""]);
    coins.push(...rows.map(({ coin_type, oldest_ms }) => ({ coinType: coin_type, oldestMs: Number(oldest_ms) })));
    if (rows.length < WATCH_ROWS) return coins;
  }
}

/** The next of everyone's waiting alerts on a coin, by id after one, for the watch. */
export async function readWaitingAlerts(db: ReadableDatabase, coinType: string, after: string | null, limit: number): Promise<StoredAlert[]> {
  return (await db.read<AlertRow>(
    `SELECT ${COLUMNS} FROM social_price_alerts a WHERE a.reached_ms IS NULL AND a.coin_type = $1 AND a.alert_id > $2::uuid ORDER BY a.alert_id LIMIT $3`,
    [coinType, after ?? NIL_ID, limit])).rows.map(alertOf);
}

/** Every waiting alert, and the newest reached ones. */
export async function readAlerts(db: ReadableDatabase, accountId: string, nowMs: number): Promise<StoredAlert[]> {
  const { rows } = await db.read<AlertRow>(
    `SELECT ${COLUMNS} FROM social_price_alerts
     WHERE account_id = $1 AND (reached_ms IS NULL OR alert_id IN (${LISTED}))`,
    [accountId, reachedSince(nowMs)],
  );
  return rows.map(alertOf);
}

/** Whether an account's alert already has these values. */
export async function isAlertSet(db: ReadableDatabase, accountId: string, alertId: string, put: PriceAlertPut): Promise<boolean> {
  return (await db.read("SELECT 1 FROM social_price_alerts WHERE alert_id = $1 AND account_id = $2 AND coin_type = $3 AND unit = $4 AND direction = $5 AND level = $6::numeric",
    [alertId, accountId, put.coin_type, put.unit, put.direction, put.level])).rows.length > 0;
}

/**
 * Sets, moves or re-arms one alert, and answers it as stored. The account row is locked first, so one account's requests
 * count one at a time and the limit holds. The values it already has change nothing, reached or not: a repeated request
 * never restarts a check. `coinCount` is how many coins the level is the worth of, null when only the same values may be answered.
 */
export async function putAlert(social: Social, accountId: string, alertId: string, put: PriceAlertPut, coinCount: string | null, nowMs: number): Promise<StoredAlert> {
  await lockSocialAccount(social, accountId);
  const held = (await social.read<AlertRow & { mine: boolean; same: boolean }>(
    `SELECT ${COLUMNS}, account_id = $2 AS mine, unit = $3 AND direction = $4 AND level = $5::numeric AS same
     FROM social_price_alerts WHERE alert_id = $1`,
    [alertId, accountId, put.unit, put.direction, put.level],
  )).rows[0];
  if (held && !held.mine) throw new SocialRouteError("not_found");
  if (held && held.coin_type !== put.coin_type) throw new SocialRouteError("invalid_request");
  if (held?.same) return alertOf(held);
  if (coinCount === null) throw new SocialRouteError("price_alert_no_supply");
  if (!held || held.reached_ms !== null) {
    const { waiting } = (await social.read<{ waiting: number }>(
      "SELECT count(*)::int AS waiting FROM social_price_alerts WHERE account_id = $1 AND reached_ms IS NULL", [accountId])).rows[0]!;
    if (waiting >= PRICE_ALERT_LIMIT) throw new SocialRouteError("price_alert_limit");
    // Requests of several accounts at once can go over this by as many: it keeps the watch's work small, and need not be exact.
    const { on_coin } = (await social.read<{ on_coin: number }>(
      `SELECT count(*)::int AS on_coin FROM (SELECT 1 FROM social_price_alerts WHERE coin_type = $1 AND reached_ms IS NULL LIMIT ${PRICE_ALERT_COIN_LIMIT}) waiting`, [put.coin_type])).rows[0]!;
    if (on_coin >= PRICE_ALERT_COIN_LIMIT) throw new SocialRouteError("price_alert_coin_limit");
  }
  await social.write("social_price_alerts",
    `DELETE FROM social_price_alerts WHERE account_id = $1 AND reached_ms IS NOT NULL AND alert_id <> $3 AND alert_id NOT IN (${LISTED})`,
    [accountId, reachedSince(nowMs), alertId]);
  const written = await social.write<AlertRow>("social_price_alerts",
    `INSERT INTO social_price_alerts AS a (alert_id, account_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $8)
     ON CONFLICT (alert_id) DO UPDATE SET unit = EXCLUDED.unit, direction = EXCLUDED.direction, level = EXCLUDED.level, coin_count = EXCLUDED.coin_count,
       armed_ms = EXCLUDED.armed_ms, checked_ms = EXCLUDED.checked_ms, reached_ms = NULL, trades_lost = false, seen_ms = NULL
     WHERE a.account_id = EXCLUDED.account_id AND a.coin_type = EXCLUDED.coin_type
     RETURNING ${COLUMNS}`,
    [alertId, accountId, put.coin_type, put.unit, put.direction, put.level, coinCount, nowMs]);
  // Another account stored this id between the read and the insert.
  if (!written.rows[0]) throw new SocialRouteError("not_found");
  return alertOf(written.rows[0]);
}

export async function removeAlert(social: Social, accountId: string, alertId: string): Promise<void> {
  await social.write("social_price_alerts", "DELETE FROM social_price_alerts WHERE alert_id = $1 AND account_id = $2", [alertId, accountId]);
}

/** Marks crossings as shown. One that is no longer the alert's own, because it was moved meanwhile, marks nothing. */
export async function markAlertsSeen(social: Social, accountId: string, shown: PriceAlertsSeen["alerts"], nowMs: number): Promise<void> {
  await social.write("social_price_alerts",
    `UPDATE social_price_alerts a SET seen_ms = $4 FROM unnest($2::uuid[], $3::bigint[]) AS shown(alert_id, reached_ms)
     WHERE a.account_id = $1 AND a.alert_id = shown.alert_id AND a.reached_ms = shown.reached_ms AND a.seen_ms IS NULL`,
    [accountId, shown.map(({ alert_id }) => alert_id), shown.map(({ reached_ms }) => reached_ms), nowMs]);
}

export type CheckedAlert = Judged<StoredAlert>;

/** All that a check began from. */
const BEGAN = ["alertId", "coin_type", "unit", "direction", "level", "coin_count", "armedMs", "checkedMs"] as const satisfies readonly (keyof StoredAlert)[];

/** How many of some checks were taken, and how many of those reached their level or may miss trades. */
export type Saved = Readonly<{ saved: number; reached: number; lost: number }>;

/**
 * Saves how far alerts were checked, and which were reached. Only an alert that still stands exactly where its check began
 * takes the result: one that was moved, removed, set again, reached or checked further by another process meanwhile keeps what
 * it has, however late this comes. Rows are locked in one order, so two processes never wait on each other.
 */
export async function saveChecks(social: Social, checks: readonly CheckedAlert[]): Promise<Saved> {
  const { rows } = await social.write<{ reached: boolean; lost: boolean }>("social_price_alerts",
    `UPDATE social_price_alerts a SET checked_ms = held.through_ms, reached_ms = held.found_ms, trades_lost = a.trades_lost OR held.lost
     FROM (
       SELECT w.alert_id, c.through_ms, c.found_ms, c.lost FROM social_price_alerts w
       JOIN unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::numeric[], $6::numeric[], $7::bigint[], $8::bigint[], $9::bigint[], $10::bigint[], $11::boolean[])
         AS c(alert_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms, through_ms, found_ms, lost)
         USING (alert_id, coin_type, unit, direction, level, coin_count, armed_ms, checked_ms)
       WHERE w.reached_ms IS NULL ORDER BY w.alert_id FOR UPDATE OF w
     ) held
     WHERE a.alert_id = held.alert_id
     RETURNING a.reached_ms IS NOT NULL AS reached, held.lost`,
    [...BEGAN.map((column) => checks.map(({ alert }) => alert[column])), checks.map(({ checkedMs }) => checkedMs), checks.map(({ reachedMs }) => reachedMs), checks.map(({ tradesLost }) => tradesLost)]);
  return { saved: rows.length, reached: rows.filter(({ reached }) => reached).length, lost: rows.filter(({ lost }) => lost).length };
}
