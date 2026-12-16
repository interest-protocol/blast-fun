import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUnderUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { walletNamingSql } from "@blast/core/modules/social/read-model/naming.ts";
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
type NotificationStepsConfig = Readonly<{ batchSize: number }>;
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
    AND a.kind IN ('trade_buy','trade_sell') AND ${ON_CURVE} AND a.coin_type IS NOT NULL AND ${LAUNCH_ID}
    AND ${NOT_DUST}`;

/**
 * The trade range of one pass: after the cursor, up to the batch end, never
 * past the watermark, of Blast curve coins only.
 */
const TRADES = `
  SELECT a.activity_id, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.timestamp_ms, a.actor,
    curve.pool_id AS launch_id, a.coin_type, a.kind, a.usd_value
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
 * `social_follows_target_idx` per named trade.
 */
const FOLLOW_INSERT = `${INSERT}
  WITH curve_batch AS MATERIALIZED (
    SELECT b.activity_id, b.kind, b.launch_id, b.actor, b.usd_value, b.timestamp_ms AS occurred_at_ms FROM (${TRADES}) b
  ), wallets AS MATERIALIZED (
    SELECT w.actor, n.account_id, n.named_from_ms
    FROM (SELECT DISTINCT actor FROM curve_batch) AS w
    CROSS JOIN LATERAL ${walletNamingSql("w.actor")} AS n
  ), named AS MATERIALIZED (
    SELECT b.activity_id, b.kind, b.launch_id, b.usd_value, b.occurred_at_ms, w.account_id AS owner_id
    FROM curve_batch b JOIN wallets w ON w.actor = b.actor
    WHERE b.occurred_at_ms >= w.named_from_ms
  )
  SELECT f.follower_account_id, 'follow', 'follow:' || e.activity_id, e.launch_id, e.owner_id, 'a:' || e.activity_id,
    e.occurred_at_ms, jsonb_strip_nulls(jsonb_build_object('usd', e.usd_value::text, 'side', CASE WHEN e.kind = 'trade_sell' THEN 'sell' ELSE 'buy' END))
  FROM named e
  JOIN social_follows f ON f.target_kind = 'account' AND f.target_id = e.owner_id::text AND f.follower_account_id <> e.owner_id
  LEFT JOIN social_notification_preferences pref ON pref.account_id = f.follower_account_id
  WHERE COALESCE(pref.people_you_follow, true)
  ${DEDUPE}`;

/**
 * Everyone who bought a coin on its curve, as `(account_id)`. Each buyer
 * wallet's owner is one indexed lookup (`social_wallet_owners` filtered by
 * address reaches every source's address index), never the whole view joined
 * per coin.
 */
function buyers(coinType: string): string {
  return `(SELECT DISTINCT o.account_id
    FROM (
      SELECT DISTINCT b.actor
      FROM chain_read_v1.activity b
      WHERE b.coin_type = ${coinType} AND b.kind = 'trade_buy' AND b.venue = 'blast_curve'
        AND b.checkpoint <= $2::bigint
    ) AS w
    CROSS JOIN LATERAL (SELECT ow.account_id FROM social_wallet_owners ow WHERE ow.address = w.actor OFFSET 0) AS o)`;
}

/**
 * A curve that filled: the coin now trades on a pool that is not its curve,
 * and that pool's `created_at_ms` is when it happened. The join to the curve
 * pool is what makes this a graduation rather than a tracked ecosystem pool
 * appearing, and it also names the launch. One row per coin whatever pools
 * follow, because `source_key` is the launch.
 *
 * The switch is `funded`, the one that used to carry "the sale you backed is
 * funded": the same news about the same money, now that a curve filling is
 * what finishes a launch.
 */
const GRADUATED_INSERT = `${INSERT}
  SELECT r.account_id, 'graduated', 'graduated:' || curve.pool_id, curve.pool_id, NULL, NULL,
    dex.created_at_ms, jsonb_build_object('venue', dex.venue)
  FROM chain_read_v1.pools dex
  JOIN chain_read_v1.pools curve ON curve.coin_type = dex.coin_type AND curve.venue = 'blast_curve'
  CROSS JOIN LATERAL ${buyers("dex.coin_type")} AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE dex.venue <> 'blast_curve' AND curve.lifecycle = 'migrated' AND ${LAUNCH_ID}
    AND dex.created_checkpoint > $1::bigint AND dex.created_checkpoint <= $2::bigint
    AND NOT EXISTS (
      SELECT 1 FROM chain_read_v1.pools earlier
      WHERE earlier.coin_type = dex.coin_type AND earlier.venue <> 'blast_curve'
        AND earlier.created_checkpoint < dex.created_checkpoint)
    AND COALESCE(pref.funded, true)
  ${DEDUPE}`;

// Reserve and target use the same raw quote atoms. Only the latest buy of
// an active curve can trigger the near-bond alert. Skip snapshots that have
// already moved past this batch, or coins already trading off the curve.
const NEAR_INSERT = `${INSERT}
  WITH candidates AS MATERIALIZED (
    SELECT DISTINCT ON (t.coin_type) t.*
    FROM (${TRADES}) t
    WHERE t.kind = 'trade_buy'
    ORDER BY t.coin_type, t.checkpoint DESC, t.tx_slot DESC, t.event_slot DESC, t.part DESC
  )
  SELECT r.account_id, 'fill', 'bonding:' || c.launch_id, c.launch_id, NULL, NULL,
    c.timestamp_ms, jsonb_build_object('progress', floor(curve.quote_reserve * 100 / NULLIF(curve.graduation_target, 0))::int)
  FROM candidates c
  JOIN chain_read_v1.pools curve ON curve.pool_key = 'blast_curve:' || c.launch_id
  CROSS JOIN LATERAL ${buyers("c.coin_type")} AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE curve.lifecycle = 'live' AND curve.graduation_target > 0
    AND curve.quote_reserve * 10 >= curve.graduation_target * 9 AND curve.quote_reserve < curve.graduation_target
    AND COALESCE(pref.almost_full, true)
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.pools p WHERE p.coin_type = c.coin_type AND p.venue <> 'blast_curve')
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity later
      WHERE later.coin_type = c.coin_type AND later.venue = 'blast_curve' AND later.kind IN ('trade_buy', 'trade_sell')
        AND (later.checkpoint, later.tx_slot, later.event_slot, later.part) > (c.checkpoint, c.tx_slot, c.event_slot, c.part))
  ${DEDUPE}`;

for (const statement of [TRADES, BATCH_END, FOLLOW_INSERT, GRADUATED_INSERT, NEAR_INSERT]) {
  assertChainReadThroughViews(statement);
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
  if (cursor.c >= bounds.checkpoint && cursor.t === SLOT_MAX && cursor.e === SLOT_MAX && cursor.p === SLOT_MAX) return {};
  const from = [cursor.ts, bounds.checkpoint, cursor.c, cursor.t, cursor.e, cursor.p] as const;
  const { rows } = await tx.read<{ c: string; t: number; e: number; p: number; ts: string }>(BATCH_END, [...from, config.batchSize]);
  const last = rows[0];
  const end: ActivityCursor = last ? { c: Number(last.c), t: last.t, e: last.e, p: last.p, ts: Number(last.ts) } : atBound;
  const range = [...from, end.c, end.t, end.e, end.p];
  const follows = await tx.write("social_notifications", FOLLOW_INSERT, range);
  const near = await tx.write("social_notifications", NEAR_INSERT, range);
  await writeStepCursor(tx, name, end);
  return { notifications_written: written(follows) + written(near) };
}

/** The graduations whose pool appeared inside (`cursor.c`, the watermark's checkpoint]. */
async function graduationStep(tx: ModuleTransaction<"social">, name: string, bounds: SocialWorkerBounds): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<{ c: number }>(tx, name);
  if (cursor === null || cursor.c >= bounds.checkpoint) {
    if (cursor === null) await writeStepCursor(tx, name, { c: bounds.checkpoint });
    return {};
  }
  const graduations = await tx.write("social_notifications", GRADUATED_INSERT, [cursor.c, bounds.checkpoint]);
  await writeStepCursor(tx, name, { c: bounds.checkpoint });
  return { notifications_written: written(graduations) };
}

export function curveNotificationSteps(config: NotificationStepsConfig): readonly SocialWorkerStep[] {
  return [
    { name: "notify-curve-trades", pipeline: "market", run: (tx, bounds) => activityStep(tx, "notify-curve-trades", bounds!, config) },
    { name: "notify-graduations", pipeline: "market", run: (tx, bounds) => graduationStep(tx, "notify-graduations", bounds!) },
  ];
}
