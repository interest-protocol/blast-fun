import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRICE_ALERT_COIN_LIMIT, PRICE_ALERT_COINS_LIMIT, PRICE_ALERT_LIMIT, PRICE_ALERT_REACHED_DAYS, PRICE_ALERT_REACHED_MAX, type PriceAlertPut, type PriceAlertsSeen } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import type { JudgedAlert } from "./reach.ts";
import type { Place } from "./read-back.ts";

type Social = ModuleTransaction<"social">;

/**
 * Some of a coin's trades that were not read yet: from `fromMs` up to a place. `failed` is the place, the oldest of them if
 * there were more, at which a read failed that has not been got past since. `tries` counts how often in a row that was so at
 * the place where it begins, and it is not asked for again before `askMs`.
 */
export type Unread = Place & Readonly<{ fromMs: number; failed: string | null; tries: number; askMs: number }>;

/**
 * One alert as stored. `level` keeps the exact digits. `checkedMs` is the time up to which its trades were read, but for those
 * that cannot be: `tradesLost` says that there are, or were when it was reached. `quoteType` is the coin that a `price_quote`
 * level counts in, and null for the others.
 */
export type StoredAlert = PriceAlertPut & Readonly<{ alertId: string; coin_count: string; quoteType: string | null; setNo: string; armedMs: number; checkedMs: number; reachedMs: number | null; tradesLost: boolean; seen: boolean }>;

type AlertRow = PriceAlertPut & Readonly<{ alert_id: string; coin_count: string; quote_type: string | null; set_no: string; armed_ms: string; reached_ms: string | null; trades_lost: boolean; seen: boolean }>;
/** What was read of a coin's trades: all up to `read_ms`, but for the unread ones. */
type CoinRow = Readonly<{ read_ms: string; unread: readonly Unread[] }>;

const COLUMNS = `alert_id::text, coin_type, unit, direction, trim_scale(level)::text AS level, trim_scale(coin_count)::text AS coin_count,
  quote_type, set_no::text, armed_ms::text, reached_ms::text, trades_lost, seen_ms IS NOT NULL AS seen`;

function alertOf({ alert_id: alertId, quote_type: quoteType, set_no: setNo, armed_ms, reached_ms, trades_lost, read_ms, unread, ...row }: AlertRow & CoinRow): StoredAlert {
  const armedMs = Number(armed_ms);
  const alert = { ...row, alertId, quoteType, setNo, armedMs, reachedMs: reached_ms === null ? null : Number(reached_ms) };
  if (alert.reachedMs !== null) return { ...alert, checkedMs: alert.reachedMs, tradesLost: trades_lost };
  const own = unread.filter(({ toMs }) => toMs > armedMs);
  return {
    ...alert, tradesLost: own.some(({ failed }) => failed !== null),
    checkedMs: Math.max(armedMs, Math.min(Number(read_ms), ...own.filter(({ failed }) => failed === null).map(({ fromMs }) => fromMs))),
  };
}

const reachedSince = (nowMs: number) => nowMs - PRICE_ALERT_REACHED_DAYS * 86_400_000;

/** Reached alerts that a page has shown and that are still listed: the newest of the recent ones. $1 the account, $2 since when. */
const RECENT = `SELECT recent.alert_id FROM social_price_alerts recent
  WHERE recent.account_id = $1 AND recent.seen_ms IS NOT NULL AND recent.reached_ms > $2
  ORDER BY recent.reached_ms DESC, recent.alert_id LIMIT ${PRICE_ALERT_REACHED_MAX}`;

/** An alert that waits, or that was reached and no page has shown yet. */
const OPEN = "seen_ms IS NULL";

/** Every open alert, and the reached ones that are still listed. */
export async function readAlerts(db: ReadableDatabase, accountId: string, nowMs: number): Promise<StoredAlert[]> {
  const { rows } = await db.read<AlertRow & CoinRow>(
    `SELECT ${COLUMNS}, c.read_ms::text, c.unread FROM social_price_alerts LEFT JOIN social_price_alert_coins c USING (coin_type)
     WHERE account_id = $1 AND (${OPEN} OR alert_id IN (${RECENT}))`,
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
 * Whoever sets an alert on a coin or saves what was read of it takes the coin's lock first. The statements after it see all
 * that the last holder did, which READ COMMITTED gives them, so never merge them into it.
 */
const COIN_LOCK = "SELECT pg_advisory_xact_lock(hashtext('social_price_alert_coin:' || $1))";
/** Taken after a coin's own by whoever sets the first alert on it. */
const COINS_LOCK = "SELECT pg_advisory_xact_lock(hashtext('social_price_alert_coins'))";

const countOf = async (social: Social, sql: string, values: readonly unknown[] = []) => (await social.read<{ count: number }>(`SELECT count(*)::int AS count FROM ${sql}`, [...values])).rows[0]!.count;

/** Refuses an alert that goes past what one coin or all coins together may have. One that waits already has its place. */
async function requirePlace(social: Social, coinType: string, alertId: string): Promise<void> {
  const { count, waits } = (await social.read<{ count: number; waits: boolean }>(
    "SELECT count(*)::int AS count, coalesce(bool_or(alert_id = $2), false) AS waits FROM social_price_alerts WHERE coin_type = $1 AND reached_ms IS NULL", [coinType, alertId])).rows[0]!;
  if (waits) return;
  if (count >= PRICE_ALERT_COIN_LIMIT) throw new SocialRouteError("price_alert_coin_limit");
  if (count) return;
  await social.read(COINS_LOCK);
  // A coin that no alert waits on anymore takes no place, though the watch may not have left it yet.
  if (await countOf(social, "social_price_alert_coins c WHERE EXISTS (SELECT 1 FROM social_price_alerts a WHERE a.coin_type = c.coin_type AND a.reached_ms IS NULL)") >= PRICE_ALERT_COINS_LIMIT) throw new SocialRouteError("price_alert_coins_limit");
}

/** What a level counts: how many coins it is the worth of, null when only the same values may be answered, and the `quoteType` of an alert. */
export type LevelIn = Readonly<{ coinCount: string | null; quoteType: string | null }>;

/**
 * Sets, moves or re-arms one alert, and answers it as stored. The account row is locked first, so one account's requests
 * count one at a time and the limit holds. The values it already has change nothing, reached or not: a repeated request
 * never restarts a check.
 */
export async function putAlert(social: Social, accountId: string, alertId: string, put: PriceAlertPut, { coinCount, quoteType }: LevelIn, nowMs: number): Promise<StoredAlert> {
  await lockSocialAccount(social, accountId);
  const held = (await social.read<AlertRow & CoinRow & { mine: boolean; same: boolean }>(
    `SELECT ${COLUMNS}, c.read_ms::text, c.unread, account_id = $2 AS mine, unit = $3 AND direction = $4 AND level = $5::numeric AND quote_type IS NOT DISTINCT FROM $6 AS same
     FROM social_price_alerts LEFT JOIN social_price_alert_coins c USING (coin_type) WHERE alert_id = $1`,
    [alertId, accountId, put.unit, put.direction, put.level, quoteType],
  )).rows[0];
  if (held && !held.mine) throw new SocialRouteError("not_found");
  if (held && held.coin_type !== put.coin_type) throw new SocialRouteError("invalid_request");
  if (held?.same) return alertOf(held);
  if (coinCount === null) throw new SocialRouteError("price_alert_no_supply");
  // The crossings that no page has shown count too: none is dropped, and a page shows them as soon as it is open.
  if (await countOf(social, `social_price_alerts WHERE account_id = $1 AND ${OPEN} AND alert_id <> $2`, [accountId, alertId]) >= PRICE_ALERT_LIMIT) throw new SocialRouteError("price_alert_limit");
  await social.read(COIN_LOCK, [put.coin_type]);
  await requirePlace(social, put.coin_type, alertId);
  const coin = (await social.write<CoinRow>("social_price_alert_coins",
    `INSERT INTO social_price_alert_coins AS c (coin_type, read_ms) VALUES ($1, $2)
     ON CONFLICT (coin_type) DO UPDATE SET read_ms = least(c.read_ms, EXCLUDED.read_ms) RETURNING read_ms::text, unread`, [put.coin_type, nowMs])).rows[0]!;
  await social.write("social_price_alerts",
    `DELETE FROM social_price_alerts WHERE account_id = $1 AND seen_ms IS NOT NULL AND alert_id <> $3 AND alert_id NOT IN (${RECENT})`,
    [accountId, reachedSince(nowMs), alertId]);
  const written = await social.write<AlertRow>("social_price_alerts",
    `INSERT INTO social_price_alerts AS a (alert_id, account_id, coin_type, unit, direction, level, coin_count, quote_type, armed_ms)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $9)
     ON CONFLICT (alert_id) DO UPDATE SET set_no = EXCLUDED.set_no, unit = EXCLUDED.unit, direction = EXCLUDED.direction, level = EXCLUDED.level,
       coin_count = EXCLUDED.coin_count, quote_type = EXCLUDED.quote_type, armed_ms = EXCLUDED.armed_ms, reached_ms = NULL, trades_lost = false, seen_ms = NULL
     WHERE a.account_id = EXCLUDED.account_id AND a.coin_type = EXCLUDED.coin_type
     RETURNING ${COLUMNS}`,
    [alertId, accountId, put.coin_type, put.unit, put.direction, put.level, coinCount, quoteType, nowMs]);
  // Another account stored this id between the read and the insert.
  if (!written.rows[0]) throw new SocialRouteError("not_found");
  return alertOf({ ...written.rows[0], ...coin });
}

export async function removeAlert(social: Social, accountId: string, alertId: string): Promise<void> {
  await social.write("social_price_alerts", "DELETE FROM social_price_alerts WHERE alert_id = $1 AND account_id = $2", [alertId, accountId]);
}

/** Marks crossings as shown. One of an alert that was set again since marks nothing. */
export async function markAlertsSeen(social: Social, accountId: string, shown: PriceAlertsSeen["alerts"], nowMs: number): Promise<void> {
  await social.write("social_price_alerts",
    `UPDATE social_price_alerts a SET seen_ms = $4 FROM unnest($2::uuid[], $3::bigint[]) AS shown(alert_id, set_no)
     WHERE a.account_id = $1 AND a.alert_id = shown.alert_id AND a.set_no = shown.set_no AND a.reached_ms IS NOT NULL AND a.seen_ms IS NULL`,
    [accountId, shown.map(({ alert_id }) => alert_id), shown.map(({ set_no }) => set_no), nowMs]);
}

/** A coin that alerts wait on, and the time up to which its trades were read. */
export type WaitingCoin = Readonly<{ coinType: string; readMs: number }>;

/** Every such coin, for the watch: `PRICE_ALERT_COINS_LIMIT` at most, and those it has not left yet. */
export async function readWaitingCoins(db: ReadableDatabase): Promise<WaitingCoin[]> {
  return (await db.read<{ coin_type: string; read_ms: string }>("SELECT coin_type, read_ms::text FROM social_price_alert_coins")).rows
    .map(({ coin_type, read_ms }) => ({ coinType: coin_type, readMs: Number(read_ms) }));
}

/** An alert that waits. `setNo` grows each time that one is set on its coin, and is never the same again. */
export type WaitingAlert = JudgedAlert & Pick<StoredAlert, "setNo" | "quoteType">;

/** What a turn of the watch begins from: a coin's waiting alerts, and what was read of its trades. `turnNo` is new after every save. */
export type CoinState = WaitingCoin & Readonly<{ turnNo: string; unread: readonly Unread[]; alerts: readonly WaitingAlert[] }>;

/** The alerts are read first. So what the row says was read before one that is not among them is that alert's too (`saveTurn`). */
export async function readCoinState(db: ReadableDatabase, coinType: string): Promise<CoinState | null> {
  const { rows } = await db.read<AlertRow>(
    `SELECT ${COLUMNS} FROM social_price_alerts WHERE coin_type = $1 AND reached_ms IS NULL LIMIT ${PRICE_ALERT_COIN_LIMIT}`, [coinType]);
  const coin = (await db.read<CoinRow & { turn_no: string }>("SELECT read_ms::text, unread, turn_no::text FROM social_price_alert_coins WHERE coin_type = $1", [coinType])).rows[0];
  return coin ? {
    coinType, readMs: Number(coin.read_ms), unread: coin.unread, turnNo: coin.turn_no,
    alerts: rows.map(({ alert_id, set_no, quote_type, unit, direction, level, coin_count, armed_ms }) => ({ alertId: alert_id, setNo: set_no, quoteType: quote_type, unit, direction, level, coin_count, armedMs: Number(armed_ms) })),
  } : null;
}

/** What a turn found out: every trade up to `throughMs` was read but for the unread ones, and these alerts were reached. */
export type CoinTurn = Readonly<{ state: CoinState; throughMs: number; unread: readonly Unread[]; reached: readonly Readonly<{ alert: WaitingAlert; reachedMs: number; tradesLost: boolean }>[] }>;

/** The time up to which its coin's trades are read now, null when another process went on with them meanwhile, and how many alerts were reached. */
export type SavedTurn = Readonly<{ readMs: number | null; reached: number }>;

/**
 * Saves a turn. An alert that was reached takes that however late it comes, as long as it still waits and was not set again: a
 * trade past its level is one whoever read it. What was read counts only from where the turn began. An alert that was set
 * since then was not judged, so its trades count as unread.
 */
export async function saveTurn(social: Social, { state: { coinType, turnNo, alerts }, throughMs, unread, reached }: CoinTurn): Promise<SavedTurn> {
  await social.read(COIN_LOCK, [coinType]);
  const found = reached.length ? await social.write("social_price_alerts",
    `UPDATE social_price_alerts a SET reached_ms = found.reached_ms, trades_lost = found.trades_lost
     FROM unnest($1::uuid[], $2::bigint[], $3::bigint[], $4::boolean[]) AS found(alert_id, set_no, reached_ms, trades_lost)
     WHERE a.alert_id = found.alert_id AND a.set_no = found.set_no AND a.reached_ms IS NULL RETURNING 1`,
    [reached.map(({ alert }) => alert.alertId), reached.map(({ alert }) => alert.setNo), reached.map(({ reachedMs }) => reachedMs), reached.map(({ tradesLost }) => tradesLost)]) : null;
  const lastSet = alerts.reduce((last, { setNo }) => (BigInt(setNo) > last ? BigInt(setNo) : last), 0n);
  const moved = (await social.write<{ read_ms: string }>("social_price_alert_coins",
    `UPDATE social_price_alert_coins SET turn_no = DEFAULT, unread = $4::jsonb,
       read_ms = least($3::bigint, (SELECT min(armed_ms) FROM social_price_alerts WHERE coin_type = $1 AND reached_ms IS NULL AND set_no > $5::bigint))
     WHERE coin_type = $1 AND turn_no = $2::bigint RETURNING read_ms::text`,
    [coinType, turnNo, throughMs, JSON.stringify(unread), String(lastSet)])).rows[0];
  return { readMs: moved ? Number(moved.read_ms) : null, reached: found?.rows.length ?? 0 };
}

/** Leaves a coin that no alert waits on. */
export async function dropCoin(social: Social, coinType: string): Promise<void> {
  await social.read(COIN_LOCK, [coinType]);
  await social.write("social_price_alert_coins",
    "DELETE FROM social_price_alert_coins WHERE coin_type = $1 AND NOT EXISTS (SELECT 1 FROM social_price_alerts WHERE coin_type = $1 AND reached_ms IS NULL)", [coinType]);
}
