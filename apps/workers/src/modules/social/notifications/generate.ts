import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUnderUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { walletNamingSql } from "@blast/core/modules/social/read-model/naming.ts";
import {
  SLOT_MAX,
  readStepCursor,
  writeStepCursor,
  type SocialWorkerBounds,
  type SocialWorkerStep,
  type SocialWorkerStepReport,
} from "../worker/steps.ts";

/**
 * The notification generator: three social worker steps that turn chain
 * events into `social_notifications` rows (0064, 0183), fanned out on write
 * to each recipient whose switch (`social_notification_preferences`, 0059)
 * is on. Chain data is read only through `chain_read_v1` views, never past
 * the watermark of the pipeline that writes it. Every insert is one
 * set-based statement (`INSERT … SELECT`, no per-recipient round trip) keyed
 * by `(account_id, source_key)` with `ON CONFLICT DO NOTHING`, so a repeated
 * pass, a restart or a replay never duplicates a notification.
 *
 * Curve coins produce `follow` and `graduated` (Jose, 2026-12-11). A
 * presale tells its backers whether it succeeded or failed (Jose,
 * 2026-12-17): `funded` and `claim`. The other presale steps (`fill`,
 * `soon`, `unlock`, and `call_up` over a sale's claim price) stay off; the
 * rows they wrote stay in the table until retention clears them and the
 * reads leave them out.
 *
 * Steps and cursors (`social_worker_state`):
 *
 * - `notify-curve-buys`: new `trade_buy` activity on a Blast curve, in total
 *   order `(checkpoint, tx_slot, event_slot, part)`, at most `batchSize`
 *   buys a pass. `follow` to the buyer's followers when the naming rule
 *   names the buyer at the buy. Trades are the market pipeline's, so the
 *   market watermark bounds it.
 * - `notify-graduations`: a coin whose curve filled and now trades on a
 *   pool, by that pool's `created_checkpoint` falling inside the step's
 *   range. `graduated` to everyone who bought the coin on its curve. A coin
 *   that is only a tracked pool never had a curve, so it is never announced.
 * - `notify-lifecycle`: new `chain_read_v1.presale_lifecycle` rows, on the
 *   presale pipeline. `funded` to the sale's backers when it reaches its
 *   target; `claim` to backers who have not claimed when it migrates (their
 *   tokens) or is cancelled (their refund, `data.refund`).
 * - `notify-retention`: deletes notifications whose event is older than the
 *   retention, in batches, at most every ten minutes (no chain read).
 *
 * A first pass starts at the watermark: history before the worker first ran
 * is not notified.
 */

export type NotificationStepsConfig = Readonly<{
  batchSize: number;
  retentionDays: number;
}>;

const DAY_MS = 86_400_000;
const RETENTION_EVERY_MS = 10 * 60_000;
const RETENTION_BATCH = 10_000;
/** An activity position past any slot in a checkpoint. */
type ActivityCursor = Readonly<{ c: number; t: number; e: number; p: number; ts: number }>;

/**
 * A buy on a Blast curve, with the launch it belongs to. The curve's pool id
 * is the launch everywhere else names (`BLAST_LAUNCH_COINS.launch_id`), and
 * it is the coin's page, so the notification can carry it and nothing more.
 */
const CURVE_BUY = `chain_read_v1.activity a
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
    AND a.kind = 'trade_buy' AND ${ON_CURVE} AND a.coin_type IS NOT NULL AND ${LAUNCH_ID}
    AND ${NOT_DUST}`;

/**
 * The buy range of one pass: after the cursor, up to the batch end, never
 * past the watermark, of Blast curve coins only.
 */
const BUYS = `
  SELECT a.activity_id, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.timestamp_ms, a.actor,
    curve.pool_id AS launch_id, a.usd_value
  FROM ${CURVE_BUY}
  WHERE ${IN_RANGE}
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($7::bigint, $8::bigint, $9::bigint, $10::bigint)`;

/** The `batchSize`-th buy after the cursor, if there are that many before the watermark. */
const BATCH_END = `
  SELECT a.checkpoint::text AS c, a.tx_slot AS t, a.event_slot AS e, a.part AS p, a.timestamp_ms::text AS ts
  FROM ${CURVE_BUY}
  WHERE ${IN_RANGE}
  ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part
  OFFSET $7::int - 1 LIMIT 1`;

const INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const PRESALE_INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, presale_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const DEDUPE = "ON CONFLICT (account_id, source_key) DO NOTHING";

/**
 * Followers of each named buyer. The batch's buys and their distinct wallets
 * are materialized once; each wallet's owner and the time the naming rule
 * starts naming it are resolved once (`walletNamingSql`); a buy is named
 * when its time is at or after that. Then one index range of
 * `social_follows_target_idx` per named buy.
 */
const FOLLOW_INSERT = `${INSERT}
  WITH buys AS MATERIALIZED (
    SELECT b.activity_id, b.launch_id, b.actor, b.usd_value, b.timestamp_ms AS occurred_at_ms FROM (${BUYS}) b
  ), wallets AS MATERIALIZED (
    SELECT w.actor, n.account_id, n.named_from_ms
    FROM (SELECT DISTINCT actor FROM buys) AS w
    CROSS JOIN LATERAL ${walletNamingSql("w.actor")} AS n
  ), named AS MATERIALIZED (
    SELECT b.activity_id, b.launch_id, b.usd_value, b.occurred_at_ms, w.account_id AS owner_id
    FROM buys b JOIN wallets w ON w.actor = b.actor
    WHERE b.occurred_at_ms >= w.named_from_ms
  )
  SELECT f.follower_account_id, 'follow', 'follow:' || e.activity_id, e.launch_id, e.owner_id, 'a:' || e.activity_id,
    e.occurred_at_ms, jsonb_strip_nulls(jsonb_build_object('usd', round(e.usd_value)::text))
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
    dex.created_at_ms, '{}'::jsonb
  FROM chain_read_v1.pools dex
  JOIN chain_read_v1.pools curve ON curve.coin_type = dex.coin_type AND curve.venue = 'blast_curve'
  CROSS JOIN LATERAL ${buyers("dex.coin_type")} AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE dex.venue <> 'blast_curve' AND ${LAUNCH_ID}
    AND dex.created_checkpoint > $1::bigint AND dex.created_checkpoint <= $2::bigint
    AND NOT EXISTS (
      SELECT 1 FROM chain_read_v1.pools earlier
      WHERE earlier.coin_type = dex.coin_type AND earlier.venue <> 'blast_curve'
        AND earlier.created_checkpoint < dex.created_checkpoint)
    AND COALESCE(pref.funded, true)
  ${DEDUPE}`;

const RETENTION_DELETE = `DELETE FROM social_notifications WHERE notification_id IN (
    SELECT notification_id FROM social_notifications WHERE occurred_at_ms < $1::bigint ORDER BY occurred_at_ms LIMIT $2::int)`;

for (const statement of [BUYS, BATCH_END, FOLLOW_INSERT, GRADUATED_INSERT]) {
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
  if (cursor.c >= bounds.checkpoint && cursor.t === SLOT_MAX) return {};
  const from = [cursor.ts, bounds.checkpoint, cursor.c, cursor.t, cursor.e, cursor.p] as const;
  const { rows } = await tx.read<{ c: string; t: number; e: number; p: number; ts: string }>(BATCH_END, [...from, config.batchSize]);
  const last = rows[0];
  const end: ActivityCursor = last ? { c: Number(last.c), t: last.t, e: last.e, p: last.p, ts: Number(last.ts) } : atBound;
  const follows = await tx.write("social_notifications", FOLLOW_INSERT, [...from, end.c, end.t, end.e, end.p]);
  await writeStepCursor(tx, name, end);
  return { notifications_written: written(follows) };
}

/**
 * A sale's backers: each account owning a wallet with a commitment, its
 * commitment summed across its wallets. `unclaimedOnly` leaves out wallets
 * that already claimed.
 */
function backers(presale: string, unclaimedOnly = false): string {
  return `(SELECT o.account_id, sum(pp.commitment) AS commitment
      FROM chain_read_v1.presale_positions pp
      CROSS JOIN LATERAL (SELECT ow.account_id FROM social_wallet_owners ow WHERE ow.address = pp.wallet OFFSET 0) AS o
      WHERE pp.presale_id = ${presale} AND pp.commitment > 0${unclaimedOnly ? " AND pp.claim_digest IS NULL" : ""}
      GROUP BY o.account_id)`;
}

/** `{c: atoms}`: what the backer committed, for the row's words. */
const MINE = "jsonb_build_object('c', r.commitment::text)";

/** A backed sale reached its target, inside (`$1`, `$2`]. The `funded` switch also mutes graduations. */
const FUNDED_INSERT = `${PRESALE_INSERT}
  SELECT r.account_id, 'funded', 'funded:' || l.presale_id, l.presale_id, NULL, 'l:' || l.presale_id || ':funded', l.timestamp_ms, ${MINE}
  FROM chain_read_v1.presale_lifecycle l
  CROSS JOIN LATERAL ${backers("l.presale_id")} AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE l.state = 'funded' AND l.checkpoint > $1::bigint AND l.checkpoint <= $2::bigint AND COALESCE(pref.funded, true)
  ${DEDUPE}`;

/** A backed sale migrated (tokens to claim) or was cancelled (a refund to claim), inside (`$1`, `$2`]. */
const CLAIM_INSERT = `${PRESALE_INSERT}
  SELECT r.account_id, 'claim', 'claim:' || l.presale_id, l.presale_id, NULL, 'l:' || l.presale_id || ':' || l.state, l.timestamp_ms,
    jsonb_build_object('refund', l.state = 'cancelled') || ${MINE}
  FROM chain_read_v1.presale_lifecycle l
  CROSS JOIN LATERAL ${backers("l.presale_id", true)} AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE l.state IN ('migrated', 'cancelled') AND l.checkpoint > $1::bigint AND l.checkpoint <= $2::bigint
    AND COALESCE(pref.claims_open, true)
  ${DEDUPE}`;

/** The sale lifecycle rows inside (`cursor.c`, the presale watermark's checkpoint]. */
async function lifecycleStep(tx: ModuleTransaction<"social">, name: string, bounds: SocialWorkerBounds): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<{ c: number }>(tx, name);
  if (cursor === null || cursor.c >= bounds.checkpoint) {
    if (cursor === null) await writeStepCursor(tx, name, { c: bounds.checkpoint });
    return {};
  }
  const funded = await tx.write("social_notifications", FUNDED_INSERT, [cursor.c, bounds.checkpoint]);
  const claims = await tx.write("social_notifications", CLAIM_INSERT, [cursor.c, bounds.checkpoint]);
  await writeStepCursor(tx, name, { c: bounds.checkpoint });
  return { notifications_written: written(funded) + written(claims) };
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

/** The four notification steps, in pass order. */
export function notificationSteps(config: NotificationStepsConfig): readonly SocialWorkerStep[] {
  let lastRetentionMs = Number.NEGATIVE_INFINITY;
  return Object.freeze([
    // Trades and pools are the market pipeline's, so its watermark bounds both reads.
    // Renamed from `notify-activity`, which read the presale pipeline: the
    // cursor is keyed by step name, so a new name starts this one at the
    // market watermark instead of inheriting a presale checkpoint.
    { name: "notify-curve-buys", pipeline: "market", run: (tx, bounds) => activityStep(tx, "notify-curve-buys", bounds!, config) },
    { name: "notify-graduations", pipeline: "market", run: (tx, bounds) => graduationStep(tx, "notify-graduations", bounds!) },
    // Sale lifecycles are the presale pipeline's. A first pass starts at its
    // watermark, so sales that ended before this step ran are not announced.
    { name: "notify-lifecycle", pipeline: "presale", run: (tx, bounds) => lifecycleStep(tx, "notify-lifecycle", bounds!) },
    {
      name: "notify-retention",
      pipeline: null,
      async run(tx, _bounds, context) {
        const at = context.now();
        if (at - lastRetentionMs < RETENTION_EVERY_MS) return {};
        const deleted = await tx.write("social_notifications", RETENTION_DELETE, [at - config.retentionDays * DAY_MS, RETENTION_BATCH]);
        lastRetentionMs = at;
        return { notifications_deleted: written(deleted) };
      },
    },
  ] satisfies SocialWorkerStep[]);
}

/** The generator's statements, for EXPLAIN checks and the scale record. */
export const NOTIFICATION_STATEMENTS = Object.freeze({
  batchEnd: BATCH_END,
  follow: FOLLOW_INSERT,
  graduated: GRADUATED_INSERT,
  funded: FUNDED_INSERT,
  claim: CLAIM_INSERT,
  retention: RETENTION_DELETE,
});
