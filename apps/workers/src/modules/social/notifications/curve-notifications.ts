import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUnderUsdSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { walletNamingSql } from "@blast/core/modules/social/read-model/naming.ts";
import { COIN_SALES } from "./coin-actions.ts";
import {
  readStepCursor,
  writeStepCursor,
  type SocialWorkerBounds,
  type SocialWorkerStep,
  type SocialWorkerStepReport,
} from "../worker/steps.ts";

// Start at the market watermark and process bounded batches of actual curve
// trades. The durable cursor and per-recipient source keys make retries safe.
const SLOT_MAX = 4_294_967_295;
type NotificationStepsConfig = Readonly<{ batchSize: number; /** Set when `coin-actions.ts` runs too. */ coinActions?: object | null }>;
type ActivityCursor = Readonly<{ c: number; t: number; e: number; p: number; ts: number }>;

const CURVE_TRADE = `chain_read_v1.activity a
  JOIN chain_read_v1.pools curve ON curve.coin_type = a.coin_type AND curve.venue = 'blast_curve'`;

/**
 * A launch id reaches a notification row, whose column only takes an object
 * id. A pool whose key does not carry one is left out here rather than
 * aborting the pass's whole insert.
 */
const LAUNCH_ID = `curve.pool_id ~ '^0x[0-9a-f]{64}$'`;

/**
 * The coin having a curve does not make the buy one: a graduated coin keeps
 * its curve pool row, so without this the row would say a trader "blasted"
 * into a coin they bought on a DEX.
 */
const ON_CURVE = `a.venue = 'blast_curve'`;

/**
 * Dust does not wake anybody: a buy proven under `TINY_TRADE_USD` is the same
 * rule Home's lists apply (`tradeUnderUsdSql`), and as there a buy whose
 * dollars are unknown is not dust, so it still sends.
 */
const NOT_DUST = `NOT ${tradeUnderUsdSql("a", `${TINY_TRADE_USD}::numeric`)}`;

const IN_RANGE = `a.timestamp_ms >= $1::bigint AND a.checkpoint <= $2::bigint
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) > ($3::bigint, $4::bigint, $5::bigint, $6::bigint)
    AND a.kind IN ('trade_buy','trade_sell') AND ${ON_CURVE} AND a.coin_type IS NOT NULL AND ${LAUNCH_ID}`;

/**
 * The trade range of one pass: after the cursor, up to the batch end, never
 * past the watermark, of Blast curve coins only.
 */
const TRADES = `
  SELECT a.activity_id, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.timestamp_ms, a.actor,
    curve.pool_id AS launch_id, a.coin_type, a.kind, trim_scale(${tradeUsdSql("a")}) AS usd_value, ${NOT_DUST} AS visible
  FROM ${CURVE_TRADE}
  WHERE ${IN_RANGE}
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($7::bigint, $8::bigint, $9::bigint, $10::bigint)`;

/** The `batchSize`-th trade after the cursor, if there are that many before the watermark. */
const BATCH_END = `
  SELECT a.checkpoint::text AS c, a.tx_slot AS t, a.event_slot AS e, a.part AS p, a.timestamp_ms::text AS ts
  FROM ${CURVE_TRADE}
  WHERE ${IN_RANGE}
  ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part
  OFFSET $7::int - 1 LIMIT 1`;

const INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const DEDUPE = "ON CONFLICT (account_id, source_key) DO NOTHING";

/**
 * Followers of each named trader. The batch's trades and their distinct wallets
 * are materialized once; each wallet's owner and the time the naming rule
 * starts naming it are resolved once (`walletNamingSql`); a trade is named
 * when its time is at or after that. Then one index range of
 * `social_follows_target_idx` per named trade. With `$11`, a dev's or launcher's
 * sale of their coin is left to `notify-coin-trades`, which keeps it to one alert,
 * and so is every trade of a coin that is a presale's.
 */
const FOLLOW_INSERT = `${INSERT}
  WITH curve_batch AS MATERIALIZED (
    SELECT b.activity_id, b.kind, b.launch_id, b.actor, b.usd_value, b.timestamp_ms AS occurred_at_ms FROM (${TRADES}) b
    WHERE b.visible AND NOT ($11::boolean AND b.kind = 'trade_sell' AND EXISTS (
      SELECT 1 FROM chain_read_v1.launch_roles roles WHERE roles.coin_type = b.coin_type AND b.actor IN (roles.dev, roles.launcher)))
      AND NOT ($11::boolean AND EXISTS (SELECT 1 FROM ${COIN_SALES} sale WHERE sale.sale_token = b.coin_type))
  ), wallets AS MATERIALIZED (
    SELECT w.actor, n.account_id, n.named_from_ms
    FROM (SELECT DISTINCT actor FROM curve_batch) AS w
    CROSS JOIN LATERAL ${walletNamingSql("w.actor")} AS n
  ), named AS MATERIALIZED (
    SELECT b.activity_id, b.kind, b.launch_id, b.actor, b.usd_value, b.occurred_at_ms, w.account_id AS owner_id
    FROM curve_batch b JOIN wallets w ON w.actor = b.actor
    WHERE b.occurred_at_ms >= w.named_from_ms
  )
  SELECT f.follower_account_id, 'follow', 'follow:' || e.activity_id, e.launch_id, e.owner_id, 'a:' || e.activity_id,
    e.occurred_at_ms, jsonb_strip_nulls(jsonb_build_object('wallet', e.actor, 'usd', e.usd_value::text, 'side', CASE WHEN e.kind = 'trade_sell' THEN 'sell' ELSE 'buy' END))
  FROM named e
  JOIN social_follows f ON f.target_kind = 'account' AND f.target_id = e.owner_id::text AND f.follower_account_id <> e.owner_id
  LEFT JOIN social_notification_preferences pref ON pref.account_id = f.follower_account_id
  WHERE COALESCE(pref.people_you_follow, true)
  ${DEDUPE}`;

// Claim each milestone once before looking up buyers. The same durable state
// holds the last delivered wallet, so a busy launch cannot block later passes.
const ENQUEUE = "INSERT INTO social_worker_state (name, value)";
const QUEUED = "ON CONFLICT (name) DO NOTHING";

const GRADUATED_INSERT = `${ENQUEUE}
  SELECT DISTINCT ON (curve.pool_id) 'bonded:' || curve.pool_id,
    jsonb_build_object('kind', 'graduated', 'coin', dex.coin_type, 'launch', curve.pool_id,
      'time', dex.created_at_ms, 'checkpoint', dex.created_checkpoint, 'data', jsonb_build_object('venue', dex.venue))
  FROM chain_read_v1.pools dex
  JOIN chain_read_v1.pools curve ON curve.coin_type = dex.coin_type AND curve.venue = 'blast_curve'
  WHERE dex.venue <> 'blast_curve' AND curve.lifecycle = 'migrated' AND ${LAUNCH_ID}
    AND dex.created_checkpoint > $1::bigint AND dex.created_checkpoint <= $2::bigint
    AND NOT EXISTS (
      SELECT 1 FROM chain_read_v1.pools earlier
      WHERE earlier.coin_type = dex.coin_type AND earlier.venue <> 'blast_curve'
        AND earlier.created_checkpoint < dex.created_checkpoint)
  ORDER BY curve.pool_id, dex.created_checkpoint, dex.pool_key
  ${QUEUED}`;

// Use the current live reserve when this coin appears in the batch. Waiting
// for the last trade of a busy curve could suppress the alert until it bonds.
// Timestamp this observation at the market cut, not at an older triggering buy.
const NEAR_INSERT = `${ENQUEUE}
  SELECT 'near:' || c.launch_id, jsonb_build_object('kind', 'fill', 'coin', c.coin_type,
    'launch', c.launch_id, 'time', $11::bigint, 'checkpoint', $2::bigint,
    'data', jsonb_build_object('progress', floor(curve.quote_reserve * 100 / NULLIF(curve.graduation_target, 0))::int))
  FROM (SELECT DISTINCT t.launch_id, t.coin_type FROM (${TRADES}) t) c
  JOIN chain_read_v1.pools curve ON curve.pool_key = 'blast_curve:' || c.launch_id
  WHERE curve.lifecycle = 'live' AND curve.graduation_target > 0
    AND curve.quote_reserve * 10 >= curve.graduation_target * 9 AND curve.quote_reserve < curve.graduation_target
  ${QUEUED}`;

// Walk the coin/time index in raw activity pages, including repeated buys.
// Deduplicating all historical wallets before LIMIT would rescan the coin on every pass.
// Keep a millisecond together. The next page starts strictly after it, so
// even a busy checkpoint is read only once, without an unindexed tie sort.
const BUYER_PAGE = `SELECT b.timestamp_ms::text AS ts, b.actor,
    (b.checkpoint <= $2::bigint AND b.kind = 'trade_buy' AND b.venue = 'blast_curve') AS bought
  FROM chain_read_v1.activity b
  WHERE b.coin_type = $1 AND b.timestamp_ms > $3::bigint AND b.timestamp_ms <= $4::bigint
  ORDER BY b.timestamp_ms FETCH FIRST ($5::int) ROWS WITH TIES`;

const BUYER_INSERT = `${INSERT}
  SELECT DISTINCT o.account_id, $2::text, $3::text, $4::text, NULL::uuid, NULL::text, $5::bigint, $6::jsonb
  FROM unnest($1::text[]) AS w(actor)
  CROSS JOIN LATERAL (
    SELECT ow.account_id FROM social_wallet_owners ow
    WHERE ow.address = w.actor AND extract(epoch FROM ow.linked_at) * 1000 <= $5::bigint OFFSET 0
  ) o
  LEFT JOIN social_notification_preferences pref ON pref.account_id = o.account_id
  WHERE COALESCE(CASE WHEN $2 = 'fill' THEN pref.almost_full ELSE pref.funded END, true)
  ${DEDUPE}`;

for (const statement of [TRADES, BATCH_END, FOLLOW_INSERT, GRADUATED_INSERT, NEAR_INSERT, BUYER_PAGE, BUYER_INSERT]) {
  assertChainReadThroughViews(statement);
}

type Milestone = Readonly<{
  kind: "fill" | "graduated"; coin: string; launch: string; time: number; checkpoint: number;
  data: Record<string, unknown>; after?: string;
}>;

async function deliverMilestone(tx: ModuleTransaction<"social">, batchSize: number): Promise<number> {
  const { rows } = await tx.read<{ name: string; value: Milestone }>(
    `SELECT name, value FROM social_worker_state
      WHERE (name LIKE 'near:%' OR name LIKE 'bonded:%') AND value ? 'kind'
      ORDER BY updated_at, name LIMIT 1 FOR UPDATE`,
  );
  const job = rows[0];
  if (!job) return 0;
  const event = job.value;
  const key = event.kind === "fill" ? "bonding" : "graduated";
  const page = await tx.read<{ actor: string; bought: boolean; ts: string }>(BUYER_PAGE, [
    event.coin, event.checkpoint, event.after ?? "-1", event.time, batchSize,
  ]);
  const result = await tx.write("social_notifications", BUYER_INSERT, [
    page.rows.filter((row) => row.bought).map((row) => row.actor), event.kind, `${key}:${event.launch}`, event.launch, event.time, JSON.stringify(event.data),
  ]);
  const last = page.rows.at(-1);
  const next = last && page.rows.length >= batchSize ? { ...event, after: last.ts } : { done: true };
  await writeStepCursor(tx, job.name, next);
  return written(result);
}

const written = (result: { rowCount: number | null }) => result.rowCount ?? 0;

async function activityStep(
  tx: ModuleTransaction<"social">,
  name: string,
  bounds: SocialWorkerBounds,
  config: NotificationStepsConfig,
): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<ActivityCursor>(tx, name);
  const atBound: ActivityCursor = { c: bounds.checkpoint, t: SLOT_MAX, e: SLOT_MAX, p: SLOT_MAX, ts: bounds.timestampMs };
  if (cursor === null) {
    await writeStepCursor(tx, name, atBound);
    return {};
  }
  if (cursor.c > bounds.checkpoint) return {};
  if (cursor.c === bounds.checkpoint && cursor.t === SLOT_MAX && cursor.e === SLOT_MAX && cursor.p === SLOT_MAX) return {};
  const from = [cursor.ts, bounds.checkpoint, cursor.c, cursor.t, cursor.e, cursor.p] as const;
  const { rows } = await tx.read<{ c: string; t: number; e: number; p: number; ts: string }>(BATCH_END, [...from, config.batchSize]);
  const last = rows[0];
  const end: ActivityCursor = last ? { c: Number(last.c), t: last.t, e: last.e, p: last.p, ts: Number(last.ts) } : atBound;
  const range = [...from, end.c, end.t, end.e, end.p];
  const follows = await tx.write("social_notifications", FOLLOW_INSERT, [...range, Boolean(config.coinActions)]);
  await tx.write("social_worker_state", NEAR_INSERT, [...range, bounds.timestampMs]);
  await writeStepCursor(tx, name, end);
  return { notifications_written: written(follows) };
}

/** The graduations whose pool appeared inside (`cursor.c`, the watermark's checkpoint]. */
async function graduationStep(tx: ModuleTransaction<"social">, name: string, bounds: SocialWorkerBounds): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<{ c: number }>(tx, name);
  if (cursor === null || cursor.c >= bounds.checkpoint) {
    if (cursor === null) await writeStepCursor(tx, name, { c: bounds.checkpoint });
    return {};
  }
  const end = Math.min(bounds.checkpoint, cursor.c + 10_000);
  await tx.write("social_worker_state", GRADUATED_INSERT, [cursor.c, end]);
  await writeStepCursor(tx, name, { c: end });
  return {};
}

export function curveNotificationSteps(config: NotificationStepsConfig): readonly SocialWorkerStep[] {
  return [
    // Beside the coin steps it asks which coins are a presale's, so it waits for that pipeline too.
    { name: "notify-curve-trades", pipeline: "market", requiredPipelines: config.coinActions ? ["market", "presale"] : ["market"], run: (tx, bounds) => activityStep(tx, "notify-curve-trades", bounds!, config) },
    { name: "notify-graduations", pipeline: "market", run: (tx, bounds) => graduationStep(tx, "notify-graduations", bounds!) },
    { name: "notify-bond-buyers", pipeline: "market", run: async (tx) => ({ notifications_written: await deliverMilestone(tx, config.batchSize) }) },
  ];
}
