import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUnderUsdSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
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
 * The notification generator: social worker steps that turn chain events into
 * `social_notifications` rows (0064, 0183), fanned out on write to each
 * recipient whose switch (`social_notification_preferences`, 0059) is on.
 * Chain data is read only through `chain_read_v1` views, never past the
 * watermark of the pipeline that writes it. Every insert is one set-based
 * statement (`INSERT … SELECT`, no per-recipient round trip) keyed by
 * `(account_id, source_key)` with `ON CONFLICT DO NOTHING`, so a repeated
 * pass, a restart or a replay never duplicates a notification.
 *
 * What a person or a coin does reaches whoever follows either (Jose,
 * 2026-12-18): "If I'm following the coin, I get it. If I'm following the dev,
 * I get it. If I follow both, I only get it once." Each such event has one
 * `source_key`, and `fanOut` sends it to the actor's followers and the coin's
 * followers (its watchlist stars) as one set, so somebody who follows both
 * still gets one row. These rows are `follow`: the kind the web already reads,
 * so a tab open on an older bundle keeps reading its page (the item schema is
 * strict about kinds), and `data.action` says which action it was.
 *
 * - The actor's followers get every action of an account the naming rule
 *   names at the event: its trades on any venue, its launches, its creator
 *   claims, its vestings and vesting claims, its airdrops and transfers.
 * - A coin's followers get its news: whatever its dev does with it (trades,
 *   creator fees, the creator caps, vestings and their claims, airdrops,
 *   transfers), and its graduation. What a stranger does with the coin is not
 *   its news: a busy coin would bury everything else, and anybody could send
 *   every follower of a popular coin a row by vesting or airdropping dust.
 * - Nobody is told about their own action.
 *
 * A presale tells its backers whether it succeeded or failed (Jose,
 * 2026-12-17): `funded` and `claim`. The other presale steps (`fill`,
 * `soon`, `unlock`, and `call_up` over a sale's claim price) stay off; the
 * rows they wrote stay in the table until retention clears them and the
 * reads leave them out.
 *
 * Steps and cursors (`social_worker_state`):
 *
 * - `notify-trades`: new trades of Blast coins (curve or venue), in total
 *   order `(checkpoint, tx_slot, event_slot, part)`, at most `batchSize` a
 *   pass, under the cursor `notify-curve-buys` that the buy-only step kept,
 *   so the rename skips nothing. Dust is left out.
 * - `notify-graduations`: a coin whose curve filled and now trades on a
 *   pool, by that pool's `created_checkpoint` falling inside the step's
 *   range. `graduated` to everyone who bought the coin on its curve and
 *   everyone following the coin. A coin that is only a tracked pool never
 *   had a curve, so it is never announced.
 * - `notify-launch-actions`: curves created (a launch), the launchpad's
 *   `CreatorFeesClaimed` and `CreatorCapsClaimed` inside the step's
 *   checkpoint range, read from the transactions' native evidence (the one
 *   view of launchpad events `blast_watcher` may read). The events are
 *   matched on the deployment's launchpad package, so another package's
 *   look-alike never counts; without one the step announces launches only.
 * - `notify-vesting`: utility vesting schedules created and claimed, on the
 *   market watermark clamped to the vesting projection's coverage.
 * - `notify-transfers` (only with `SOCIAL_NOTIFY_TRANSFERS`): a wallet
 *   sending a Blast coin to other wallets in one transaction (an airdrop
 *   with two or more recipients, else a transfer), from the receipt
 *   movements, clamped to their and the vesting projection's coverage.
 *   Trades and vesting fundings in the same transaction are not transfers.
 *   It stays off until blast-infra indexes the movements by checkpoint:
 *   without that index each pass would scan every movement.
 *
 * Each checkpoint-range step reads at most `RANGE_MAX` checkpoints a pass, so
 * catching up after an outage is many small passes, not one huge read.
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
  /** The deployment's launchpad original package id; null announces launches but no creator claims. */
  launchpadPackage?: string | null;
  /** The selected network, as `projection_coverage` names it (`mainnet` by default). */
  network?: string;
  /** Whether `notify-transfers` runs (`SOCIAL_NOTIFY_TRANSFERS`; off by default, see above). */
  notifyTransfers?: boolean;
}>;

const DAY_MS = 86_400_000;
const RETENTION_EVERY_MS = 10 * 60_000;
const RETENTION_BATCH = 10_000;
/** The most checkpoints a range step reads in one pass: minutes of chain, so a catch-up is many small passes. */
const RANGE_MAX = 600;
/** An activity position past any slot in a checkpoint. */
type ActivityCursor = Readonly<{ c: number; t: number; e: number; p: number; ts: number }>;

/**
 * A trade of a Blast coin, with the launch it belongs to. The curve's pool id
 * is the launch everywhere else names (`BLAST_LAUNCH_COINS.launch_id`), and
 * it is the coin's page, so the notification can carry it and nothing more.
 * A graduated coin keeps its curve pool row, so its venue trades join here
 * too (`data.dex` says so, because "blasted into" is a curve buy's word).
 */
const COIN_TRADE = `chain_read_v1.activity a
  JOIN chain_read_v1.pools curve ON curve.coin_type = a.coin_type AND curve.venue = 'blast_curve'`;

/**
 * A launch id reaches a notification row, whose column only takes an object
 * id. A pool whose key does not carry one is left out here rather than
 * aborting the pass's whole insert.
 */
const LAUNCH_ID = `curve.pool_id ~ '^0x[0-9a-f]{64}$'`;

/**
 * The coin's dev: the wallet that launched it, or the one that claimed its
 * creator caps (`coins.creator`), as Home's Dev figures and chart markers
 * name it. `c` is the coin's `chain_read_v1.coins` row, `wallet` the actor.
 */
function isDev(wallet: string): string {
  return `COALESCE(${wallet} = c.launcher OR ${wallet} = c.creator, false)`;
}

/** `data.dev` when the actor is the coin's dev, for the row's words. */
function devFlag(wallet: string): string {
  return `'dev', CASE WHEN ${isDev(wallet)} THEN true END`;
}

/**
 * Dust does not wake anybody: a trade proven under `TINY_TRADE_USD` is the
 * same rule Home's lists apply (`tradeUnderUsdSql`), and as there a trade
 * whose dollars are unknown is not dust, so it still sends.
 */
const NOT_DUST = `NOT ${tradeUnderUsdSql("a", `${TINY_TRADE_USD}::numeric`)}`;

const IN_RANGE = `a.timestamp_ms >= $1::bigint AND a.checkpoint <= $2::bigint
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) > ($3::bigint, $4::bigint, $5::bigint, $6::bigint)
    AND a.kind IN ('trade_buy', 'trade_sell') AND a.coin_type IS NOT NULL AND ${LAUNCH_ID}
    AND ${NOT_DUST}`;

/**
 * The trades of one pass as events: after the cursor, up to the batch end,
 * never past the watermark, of Blast coins only. The actor's followers get
 * each; the coin's followers only its dev's.
 */
const TRADE_EVENTS = `
  SELECT 'follow:' || a.activity_id AS source_key, 'follow' AS kind, curve.pool_id AS launch_id, a.coin_type, a.actor,
    a.timestamp_ms AS occurred_at_ms,
    jsonb_strip_nulls(jsonb_build_object('usd', round(${tradeUsdSql("a")})::text,
      'side', CASE WHEN a.kind = 'trade_sell' THEN 'sell' END,
      'dex', CASE WHEN a.venue IS DISTINCT FROM 'blast_curve' THEN true END,
      ${devFlag("a.actor")})) AS data,
    'a:' || a.activity_id AS entry_id, ${isDev("a.actor")} AS coin_news
  FROM ${COIN_TRADE}
  LEFT JOIN chain_read_v1.coins c ON c.coin_type = a.coin_type
  WHERE ${IN_RANGE}
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($7::bigint, $8::bigint, $9::bigint, $10::bigint)`;

/** The `batchSize`-th trade after the cursor, if there are that many before the watermark. */
const BATCH_END = `
  SELECT a.checkpoint::text AS c, a.tx_slot AS t, a.event_slot AS e, a.part AS p, a.timestamp_ms::text AS ts
  FROM ${COIN_TRADE}
  WHERE ${IN_RANGE}
  ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part
  OFFSET $7::int - 1 LIMIT 1`;

const INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const PRESALE_INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, presale_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const DEDUPE = "ON CONFLICT (account_id, source_key) DO NOTHING";

/**
 * One event set to its recipients, as one insert. `events` yields
 * `(source_key, kind, launch_id, coin_type, actor, occurred_at_ms, data,
 * entry_id, coin_news)`, one row per event.
 *
 * The events and their distinct actor wallets are materialized once; each
 * wallet's owner and the time the naming rule starts naming it are resolved
 * once (`walletNamingSql`), and an event names its actor (`actor_account_id`)
 * when its time is at or after that. Its recipients are one set: the named
 * actor's followers (`social_follows_target_idx`) and, when it is the coin's
 * news, the coin's followers (`social_watchlist_presale_idx`, which keys a
 * curve coin by its type). `UNION` makes somebody who follows both one
 * recipient, and the `(account_id, source_key)` key makes a later pass, or a
 * second step's insert of the same event, add nothing. Whoever owns the
 * actor's wallet is never a recipient. Both kinds of follow answer to the
 * one switch, `people_you_follow` ("People and coins you follow").
 */
function fanOut(events: string): string {
  return `${INSERT}
  WITH events (source_key, kind, launch_id, coin_type, actor, occurred_at_ms, data, entry_id, coin_news) AS MATERIALIZED (${events}
  ), wallets AS MATERIALIZED (
    SELECT w.actor, n.account_id, n.named_from_ms
    FROM (SELECT DISTINCT actor FROM events WHERE actor IS NOT NULL) AS w
    CROSS JOIN LATERAL ${walletNamingSql("w.actor")} AS n
  ), named AS MATERIALIZED (
    SELECT e.source_key, e.kind, e.launch_id, e.coin_type, e.actor, e.occurred_at_ms, e.data, e.entry_id, e.coin_news,
      w.account_id AS owner_id
    FROM events e
    LEFT JOIN wallets w ON w.actor = e.actor AND e.occurred_at_ms >= w.named_from_ms
  )
  SELECT r.account_id, e.kind, e.source_key, e.launch_id, e.owner_id, e.entry_id, e.occurred_at_ms, e.data
  FROM named e
  CROSS JOIN LATERAL (
    SELECT f.follower_account_id AS account_id FROM social_follows f
    WHERE e.owner_id IS NOT NULL AND f.target_kind = 'account' AND f.target_id = e.owner_id::text
    UNION
    SELECT w.account_id FROM social_watchlist w WHERE e.coin_news AND w.presale_id = e.coin_type
  ) AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE COALESCE(pref.people_you_follow, true)
    AND (e.owner_id IS NULL OR r.account_id <> e.owner_id)
    AND NOT EXISTS (SELECT 1 FROM social_wallet_owners mine WHERE mine.address = e.actor AND mine.account_id = r.account_id)
  ${DEDUPE}`;
}

const TRADE_INSERT = fanOut(TRADE_EVENTS);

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
 * follow, because `source_key` is the launch. It reaches the coin's curve
 * buyers and its followers, once each.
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
  CROSS JOIN LATERAL (
    SELECT account_id FROM ${buyers("dex.coin_type")} AS b
    UNION
    SELECT w.account_id FROM social_watchlist w WHERE w.presale_id = dex.coin_type
  ) AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE dex.venue <> 'blast_curve' AND ${LAUNCH_ID}
    AND dex.created_checkpoint > $1::bigint AND dex.created_checkpoint <= $2::bigint
    AND NOT EXISTS (
      SELECT 1 FROM chain_read_v1.pools earlier
      WHERE earlier.coin_type = dex.coin_type AND earlier.venue <> 'blast_curve'
        AND earlier.created_checkpoint < dex.created_checkpoint)
    AND COALESCE(pref.funded, true)
  ${DEDUPE}`;

/** A Blast coin's curve and its coin row, for an event that names the coin by type (`coinType`). */
function coinOf(coinType: string): string {
  return `JOIN chain_read_v1.pools curve ON curve.coin_type = ${coinType} AND curve.venue = 'blast_curve'
  LEFT JOIN chain_read_v1.coins c ON c.coin_type = curve.coin_type`;
}

/** Curves created inside (`$1`, `$2`]: their launcher launched a coin. Nobody follows the coin yet. */
const LAUNCH_EVENTS = `
  SELECT 'launch:' || curve.pool_id, 'follow', curve.pool_id, curve.coin_type, c.launcher, curve.created_at_ms,
    jsonb_build_object('action', 'launch', 'dev', true), NULL::text, false
  FROM chain_read_v1.pools curve
  JOIN chain_read_v1.coins c ON c.coin_type = curve.coin_type
  WHERE curve.venue = 'blast_curve' AND ${LAUNCH_ID}
    AND curve.created_checkpoint > $1::bigint AND curve.created_checkpoint <= $2::bigint`;

/**
 * A launchpad event of type `name` inside (`$1`, `$2`], of package `$3`, from
 * the transactions' native evidence, with its Blast coin: the event's first
 * type argument (`Event<Meme, Quote>`). Only the defining module can emit an
 * event type, so matching the launchpad's package rules out look-alikes. `ev`
 * is the event and `e` its transaction.
 */
function launchpadEvents(name: string, joins = ""): string {
  return `chain_read_v1.transaction_evidence e
  CROSS JOIN LATERAL jsonb_array_elements(e.events) AS ev
  ${coinOf("substring(ev->>'eventType' from '<([^,<>]+)')")}
  ${joins}
  WHERE e.checkpoint > $1::bigint AND e.checkpoint <= $2::bigint AND e.success AND ${LAUNCH_ID}
    AND split_part(ev->>'eventType', '<', 1) = $3::text || '::events::${name}'`;
}

/**
 * The little-endian u64 at byte `offset` of an event's BCS (base64 in the
 * evidence), as numeric text. `CreatorFeesClaimed` is `{launch_id: ID,
 * meme_amount: u64, quote_amount: u64}` (the SDK's `launchpadEventBcs`), so
 * its quote amount starts at byte 40. Too short a BCS gives null rather than
 * aborting the pass.
 */
function bcsU64(offset: number): string {
  return `CASE WHEN octet_length(decode(ev->>'bcs', 'base64')) >= ${offset + 8} THEN
    (SELECT sum(get_byte(decode(ev->>'bcs', 'base64'), ${offset} + i)::numeric * (256::numeric ^ i))
    FROM generate_series(0, 7) AS i)::numeric(20, 0)::text END`;
}

/**
 * The launchpad's `CreatorFeesClaimed<Meme, Quote>`: the signer presented
 * the launch's fee cap and took its curve fees. The quote amount and its
 * coin's decimals and symbol go in `data` for the words.
 */
const CREATOR_FEE_EVENTS = `
  SELECT 'creator_fees:' || e.digest || ':' || curve.pool_id, 'follow', curve.pool_id, curve.coin_type, e.sender, e.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'creator_fees', 'q', ${bcsU64(40)},
      'qd', q.decimals, 'qs', q.symbol, ${devFlag("e.sender")})),
    NULL::text, true
  FROM ${launchpadEvents("CreatorFeesClaimed", "LEFT JOIN chain_read_v1.coin_metadata q ON q.coin_type = curve.quote_type")}`;

/**
 * The launchpad's `CreatorCapsClaimed<Meme, Quote>`: an account creator
 * claimed the launch's creator caps. Its sender is the dev from here on.
 */
const CREATOR_CAPS_EVENTS = `
  SELECT 'creator_caps:' || e.digest || ':' || curve.pool_id, 'follow', curve.pool_id, curve.coin_type, e.sender, e.timestamp_ms,
    jsonb_build_object('action', 'creator_caps', 'dev', true), NULL::text, true
  FROM ${launchpadEvents("CreatorCapsClaimed")}`;

/** A launch, and (with a launchpad package) its creator fee and cap claims, inside (`$1`, `$2`]. */
const LAUNCH_INSERT = fanOut(LAUNCH_EVENTS);
const CREATOR_INSERT = fanOut(`${CREATOR_FEE_EVENTS}
  UNION ALL ${CREATOR_CAPS_EVENTS}`);

/**
 * Vesting inside (`$1`, `$2`]: a schedule of a Blast coin created (its
 * creator locked coins) and a claim from one (its beneficiary took what had
 * unlocked). The coin's news when its dev did it.
 */
const VESTING_EVENTS = `
  SELECT 'vest:' || s.schedule_id, 'follow', curve.pool_id, s.coin_type, s.creator, s.created_timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'vest', 'm', s.total::text, 'md', s.coin_decimals, ${devFlag("s.creator")})),
    NULL::text, ${isDev("s.creator")}
  FROM chain_read_v1.utility_vesting_schedules s
  ${coinOf("s.coin_type")}
  WHERE s.created_checkpoint > $1::bigint AND s.created_checkpoint <= $2::bigint AND ${LAUNCH_ID}
  UNION ALL
  SELECT 'vest_claim:' || v.checkpoint || ':' || v.tx_slot || ':' || v.event_slot, 'follow', curve.pool_id, s.coin_type,
    s.beneficiary, v.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'vest_claim', 'm', v.payload->>'amount', 'md', s.coin_decimals, ${devFlag("s.beneficiary")})),
    NULL::text, ${isDev("s.beneficiary")}
  FROM chain_read_v1.utility_vesting_events v
  JOIN chain_read_v1.utility_vesting_schedules s ON s.schedule_id = v.schedule_id
  ${coinOf("s.coin_type")}
  WHERE v.kind = 'claimed' AND v.checkpoint > $1::bigint AND v.checkpoint <= $2::bigint AND ${LAUNCH_ID}`;

const VESTING_INSERT = fanOut(VESTING_EVENTS);

/** The vesting projection's coverage on network `$2`: no row while it is faulted or empty. */
const VESTING_COVERAGE = `FROM chain_read_v1.projection_coverage
  WHERE pipeline = 'vesting' AND network = $2::text AND fault_checkpoint IS NULL AND checkpoint IS NOT NULL`;

/** The vesting projection's last covered checkpoint at or under `$1` on network `$2`. */
const VESTING_HIGH = `SELECT least($1::bigint, checkpoint)::text AS high ${VESTING_COVERAGE}`;

/**
 * A wallet sending a Blast coin to other wallets in one transaction inside
 * (`$1`, `$2`]. The receipts record every owner's change of a covered coin,
 * whether by native transfer (with a counterparty) or into address balances
 * (`0x2::coin::send_funds`, as Blast's Airdrop tool sends, with none), so
 * each transaction's owners are netted per coin: exactly one owner lost
 * coins, and the owners that gained them are its recipients, who got all of
 * it (a deposit that paid a fee to some address is not a transfer). Coins that went
 * into an object (a pool, a vesting, a sale) have no recipient, so they are
 * not a transfer; nor is a transaction that traded the coin or funded a
 * vesting of it. Two or more recipients is an airdrop, else a transfer; the
 * coin's news when its dev sent it. The key is the transaction and the launch
 * (a coin type can be too long for a key).
 */
const TRANSFER_EVENTS = `
  SELECT CASE WHEN g.recipients > 1 THEN 'airdrop:' ELSE 'transfer:' END || g.digest || ':' || curve.pool_id,
    'follow', curve.pool_id, g.coin_type, g.owner, g.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', CASE WHEN g.recipients > 1 THEN 'airdrop' ELSE 'transfer' END,
      'm', g.sent::text, 'md', c.decimals, 'n', g.recipients, ${devFlag("g.owner")})),
    NULL::text, ${isDev("g.owner")}
  FROM (
    SELECT n.digest, n.coin_type, min(n.checkpoint) AS checkpoint, min(n.timestamp_ms) AS timestamp_ms,
      min(n.owner) FILTER (WHERE n.net < 0) AS owner, -sum(n.net) FILTER (WHERE n.net < 0) AS sent,
      count(*) FILTER (WHERE n.net > 0)::int AS recipients
    FROM (
      SELECT m.digest, m.coin_type, m.owner, min(m.checkpoint) AS checkpoint, min(m.timestamp_ms) AS timestamp_ms,
        sum(m.received) - sum(m.sent) AS net
      FROM chain_read_v1.blast_pnl_receipt_movements m
      JOIN chain_read_v1.blast_pnl_receipt_coverage r ON r.coin_type = m.coin_type AND m.checkpoint >= r.first_checkpoint
      WHERE m.checkpoint > $1::bigint AND m.checkpoint <= $2::bigint
      GROUP BY m.digest, m.coin_type, m.owner
    ) AS n
    GROUP BY n.digest, n.coin_type
    HAVING count(*) FILTER (WHERE n.net < 0) = 1 AND count(*) FILTER (WHERE n.net > 0) >= 1 AND sum(n.net) = 0
  ) AS g
  ${coinOf("g.coin_type")}
  WHERE ${LAUNCH_ID}
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.utility_vesting_schedules s
      WHERE s.coin_type = g.coin_type AND s.created_checkpoint = g.checkpoint AND s.created_digest = g.digest)
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.coin_type = g.coin_type
      AND a.checkpoint = g.checkpoint AND a.digest = g.digest AND a.kind IN ('trade_buy', 'trade_sell'))`;

const TRANSFER_INSERT = fanOut(TRANSFER_EVENTS);

/**
 * The checkpoint at or under `$1` that both the receipts (one figure for
 * every coin) and the vesting projection on network `$2` cover, since a
 * vesting funding is told apart by its schedule. None before both have one.
 */
const TRANSFER_HIGH = `SELECT least($1::bigint, min(r.through_checkpoint), v.checkpoint)::text AS high
  FROM chain_read_v1.blast_pnl_receipt_coverage r
  CROSS JOIN (SELECT checkpoint ${VESTING_COVERAGE}) AS v
  GROUP BY v.checkpoint
  HAVING min(r.through_checkpoint) IS NOT NULL`;

const RETENTION_DELETE = `DELETE FROM social_notifications WHERE notification_id IN (
    SELECT notification_id FROM social_notifications WHERE occurred_at_ms < $1::bigint ORDER BY occurred_at_ms LIMIT $2::int)`;

for (const statement of [TRADE_EVENTS, BATCH_END, TRADE_INSERT, GRADUATED_INSERT, LAUNCH_INSERT, CREATOR_INSERT,
  VESTING_INSERT, VESTING_HIGH, TRANSFER_INSERT, TRANSFER_HIGH]) {
  assertChainReadThroughViews(statement);
}

const written = (result: { rowCount: number | null }) => result.rowCount ?? 0;

/** The cursor `notify-trades` keeps: the buy-only step's, so renaming it skipped and repeated nothing. */
const TRADE_CURSOR = "notify-curve-buys";

async function tradeStep(
  tx: ModuleTransaction<"social">,
  bounds: SocialWorkerBounds,
  config: NotificationStepsConfig,
): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<ActivityCursor>(tx, TRADE_CURSOR);
  const atBound: ActivityCursor = { c: bounds.checkpoint, t: SLOT_MAX, e: SLOT_MAX, p: SLOT_MAX, ts: bounds.timestampMs };
  if (cursor === null) {
    await writeStepCursor(tx, TRADE_CURSOR, atBound);
    return {};
  }
  if (cursor.c >= bounds.checkpoint && cursor.t === SLOT_MAX) return {};
  const from = [cursor.ts, bounds.checkpoint, cursor.c, cursor.t, cursor.e, cursor.p] as const;
  const { rows } = await tx.read<{ c: string; t: number; e: number; p: number; ts: string }>(BATCH_END, [...from, config.batchSize]);
  const last = rows[0];
  const end: ActivityCursor = last ? { c: Number(last.c), t: last.t, e: last.e, p: last.p, ts: Number(last.ts) } : atBound;
  const trades = await tx.write("social_notifications", TRADE_INSERT, [...from, end.c, end.t, end.e, end.p]);
  await writeStepCursor(tx, TRADE_CURSOR, end);
  return { notifications_written: written(trades) };
}

/**
 * A checkpoint-range step: its inserts over (`cursor.c`, `high`], where
 * `high` is the watermark's checkpoint, or less when `clamp` says the data's
 * own projection covers less (null: nothing covered yet, so wait), and at
 * most `RANGE_MAX` past the cursor. A first pass starts at the high mark.
 */
async function rangeStep(
  tx: ModuleTransaction<"social">,
  name: string,
  bounds: SocialWorkerBounds,
  inserts: readonly Readonly<{ sql: string; parameters?: readonly unknown[] }>[],
  clamp?: Readonly<{ sql: string; parameters: readonly unknown[] }>,
): Promise<SocialWorkerStepReport> {
  let high = bounds.checkpoint;
  if (clamp) {
    const { rows } = await tx.read<{ high: string }>(clamp.sql, [bounds.checkpoint, ...clamp.parameters]);
    if (!rows[0]) return {};
    high = Number(rows[0].high);
  }
  const cursor = await readStepCursor<{ c: number }>(tx, name);
  if (cursor === null || cursor.c >= high) {
    if (cursor === null) await writeStepCursor(tx, name, { c: high });
    return {};
  }
  high = Math.min(high, cursor.c + RANGE_MAX);
  let total = 0;
  for (const insert of inserts) {
    total += written(await tx.write("social_notifications", insert.sql, [cursor.c, high, ...(insert.parameters ?? [])]));
  }
  await writeStepCursor(tx, name, { c: high });
  return { notifications_written: total };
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

/** The notification steps, in pass order. */
export function notificationSteps(config: NotificationStepsConfig): readonly SocialWorkerStep[] {
  let lastRetentionMs = Number.NEGATIVE_INFINITY;
  const launchpad = config.launchpadPackage ?? null;
  const network = [config.network ?? "mainnet"];
  const launchInserts = [
    { sql: LAUNCH_INSERT },
    ...(launchpad === null ? [] : [{ sql: CREATOR_INSERT, parameters: [launchpad] }]),
  ];
  return Object.freeze([
    // Trades and pools are the market pipeline's, so its watermark bounds both reads.
    { name: "notify-trades", pipeline: "market", run: (tx, bounds) => tradeStep(tx, bounds!, config) },
    { name: "notify-graduations", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-graduations", bounds!, [{ sql: GRADUATED_INSERT }]) },
    { name: "notify-launch-actions", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-launch-actions", bounds!, launchInserts) },
    // Vesting and receipts have their own projections: each step stops at what they cover.
    { name: "notify-vesting", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-vesting", bounds!, [{ sql: VESTING_INSERT }], { sql: VESTING_HIGH, parameters: network }) },
    ...(config.notifyTransfers
      ? [{ name: "notify-transfers", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-transfers", bounds!, [{ sql: TRANSFER_INSERT }], { sql: TRANSFER_HIGH, parameters: network }) }] satisfies SocialWorkerStep[]
      : []),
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
  follow: TRADE_INSERT,
  graduated: GRADUATED_INSERT,
  launch: LAUNCH_INSERT,
  creator: CREATOR_INSERT,
  vesting: VESTING_INSERT,
  vestingHigh: VESTING_HIGH,
  transfers: TRANSFER_INSERT,
  transfersHigh: TRANSFER_HIGH,
  funded: FUNDED_INSERT,
  claim: CLAIM_INSERT,
  retention: RETENTION_DELETE,
});
