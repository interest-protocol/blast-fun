import { SMALL_TRADE_USD, TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUnderUsdSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { walletNamingSql } from "@blast/core/modules/social/read-model/naming.ts";
import {
  readStepCursor,
  writeStepCursor,
  type SocialWorkerBounds,
  type SocialWorkerStep,
  type SocialWorkerStepReport,
} from "../worker/steps.ts";
import { UNSOLD_LEFTOVER } from "@blast/server/modules/social/portfolio/trade-evidence.ts";

/**
 * Coin actions to the people who follow the actor or the coin (Jose,
 * 2026-12-18): "If I'm following the coin, I get it. If I'm following the dev,
 * I get it. If I follow both, I only get it once." Social worker steps beside
 * the curve and presale ones (`curve-notifications.ts`, `generate.ts`), which
 * they leave as they are; all of them run only with `SOCIAL_NOTIFY_COIN_ACTIONS`.
 *
 * Each event has one `source_key`, and `fanOut` sends it to the actor's
 * followers and the coin's followers (its watchlist stars) as one set, so
 * somebody who follows both gets one row. Where `notify-curve-trades` or the
 * graduation job writes the same event, the key is the same
 * (`follow:<activity_id>`, `graduated:<launch>`), so whichever step writes it
 * first decides the row and the other adds nothing for that account. Rows are
 * `follow` (`data.action` says which action) or `graduated`: launch rows, that
 * only clients asking for coins (`curves=1`) read, or for a coin that began as a
 * presale rows of that sale.
 *
 * - The actor's followers get every action of an account the naming rule
 *   names at the event: its trades on any venue, its launches, its creator
 *   fee and cap claims, its vestings and vesting claims, its airdrops and
 *   transfers.
 * - A coin's followers get what its dev does with it, and its graduation.
 *   What a stranger does with the coin is not its news: a busy coin would
 *   bury everything else, and anybody could reach a popular coin's followers
 *   by vesting or airdropping dust.
 * - The dev is the wallet that owns the coin's fee cap now, the launcher until
 *   it is claimed (`chain_read_v1.launch_roles`); a presale's is its creator, as
 *   its page names it. A launcher who handed the cap over and then sells is
 *   news too, named as the launcher: otherwise moving the cap would hide the
 *   sale. "A dev's sale" below is either.
 * - A coin's holders hear when its dev sells it, followed or not (Jose,
 *   2026-12-23): accounts whose wallet holds at least `SMALL_TRADE_USD` of the
 *   coin at the sale's own price.
 * - A dev selling in many small steps is one alert, not a list: nobody, holder
 *   or follower, hears of a sale under `DEV_SALE_MIN_USD`, nor of one within
 *   `DEV_SALE_QUIET_MS` of the last they heard of for that coin, unless it is
 *   at least twice as large, so a dump after a small sale still gets through.
 *   The Signals page adds up what the dev sold since (`signals.ts`).
 * - Nobody is told about their own action. Every row with an actor carries
 *   the acting `wallet`, which the reads check against the actor's account.
 *
 * Steps (cursors in `social_worker_state`, each starting at the watermark):
 *
 * - `notify-coin-trades`: trades of Blast coins on any venue, dust left out,
 *   in total order `(checkpoint, tx_slot, event_slot, part)`, `batchSize` a
 *   pass, in the data shape `notify-curve-trades` writes (`wallet`, `usd`,
 *   `side`) plus `dex` and `dev`. The devs' own sales go one after the other,
 *   since each depends on who heard of the one before; `notify-curve-trades`
 *   leaves them to this step.
 * - `notify-coin-graduations`: a graduation (the same rule and data as the
 *   graduation job) to the coin's followers, under the `funded` switch.
 * - `notify-launch-actions`: curves created, and the launchpad's
 *   `CreatorFeesClaimed` and `CreatorCapsClaimed` read from the transactions'
 *   native evidence, matched on the deployment's launchpad package.
 * - `notify-vesting`: utility vesting created and claimed, clamped to the
 *   vesting projection's coverage.
 * - `notify-transfers` (only with `SOCIAL_NOTIFY_TRANSFERS`): airdrops and
 *   transfers from the receipt movements, clamped to their and the vesting
 *   projection's coverage. Off until blast-infra indexes the movements by
 *   checkpoint: without that index each pass would scan every movement.
 *
 * Each checkpoint-range step reads at most `RANGE_MAX` checkpoints a pass.
 */

export type CoinActionStepsConfig = Readonly<{
  batchSize: number;
  /** The deployment's launchpad original package id; null announces launches but no creator claims. */
  launchpadPackage: string | null;
  /** The selected network, as `projection_coverage` names it. */
  network: string;
  /** Whether `notify-transfers` runs (`SOCIAL_NOTIFY_TRANSFERS`). */
  notifyTransfers: boolean;
}>;

/** The smallest sale by a coin's dev that anybody hears of; one whose dollars are unknown counts. */
const DEV_SALE_MIN_USD = 10;
/** How long a dev's next sales of the coin stay quiet after one somebody heard of. */
const DEV_SALE_QUIET_MS = 3_600_000;
/** The most sales of one coin by its dev a pass takes, one statement each; a pass with more ends at that one. */
const DEV_SALES_A_PASS = 20;

/** A slot past any in a checkpoint. */
const SLOT_MAX = 4_294_967_295;
/** The most checkpoints a range step reads in one pass: minutes of chain, so a catch-up is many small passes. */
const RANGE_MAX = 600;
/** An activity position. */
type ActivityCursor = Readonly<{ c: number; t: number; e: number; p: number; ts: number }>;
/** One as PostgreSQL answers it. */
type ActivityRow = Readonly<{ c: string; t: number; e: number; p: number; ts: string }>;

/**
 * A launch id reaches a notification row, whose column only takes an object
 * id. A pool whose key does not carry one is left out here rather than
 * aborting the pass's whole insert.
 */
const LAUNCH_ID = `curve.pool_id ~ '^0x[0-9a-f]{64}$'`;

/** The presales a coin can have begun as: a cancelled one sold nothing. */
export const COIN_SALES = `(SELECT * FROM ${SHOWN_PRESALES} known WHERE known.lifecycle <> 'cancelled')`;

/** Every coin with a curve, as a launch: its curve's pool id (`BLAST_LAUNCH_COINS.launch_id`). */
const CURVE_COINS = `(
    SELECT curve.coin_type, curve.pool_id AS coin_key, curve.pool_id AS launch_id, NULL::text AS presale_id,
      NULL::text AS sale_creator, NULL::int AS sale_decimals
    FROM chain_read_v1.pools curve WHERE curve.venue = 'blast_curve' AND ${LAUNCH_ID})`;

/**
 * Every Blast coin that trades, by what it began as. `coin_key` is that and
 * the coin's page: a launch or a presale, which wins as it does on Home. A
 * graduated coin keeps its curve pool row, so its venue trades find it too
 * (`data.dex` says so).
 */
const BLAST_COINS = `(
    SELECT curve.* FROM ${CURVE_COINS} curve
    WHERE NOT EXISTS (SELECT 1 FROM ${COIN_SALES} sale WHERE sale.sale_token = curve.coin_type)
    UNION ALL
    SELECT sale.sale_token, sale.presale_id, NULL, sale.presale_id, sale.creator, sale.sale_decimals::int
    FROM ${COIN_SALES} sale)`;

const COIN_TRADE = `chain_read_v1.activity a
  JOIN ${BLAST_COINS} coin ON coin.coin_type = a.coin_type`;

/** The wallets behind `coin`, as `roles`: a presale's creator is both its dev and who launched it. */
const ROLES = `LEFT JOIN chain_read_v1.launch_roles launch ON launch.coin_type = coin.coin_type AND coin.launch_id IS NOT NULL
  CROSS JOIN LATERAL (SELECT COALESCE(coin.sale_creator, launch.dev) AS dev, COALESCE(coin.sale_creator, launch.launcher) AS launcher) roles`;

/** Whether `wallet` is the coin's dev now, as Home's Dev figures and chart markers name it. */
function isDev(wallet: string): string {
  return `COALESCE(${wallet} = roles.dev, false)`;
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
    AND a.kind IN ('trade_buy', 'trade_sell') AND a.coin_type IS NOT NULL
    AND ${NOT_DUST} AND NOT ${UNSOLD_LEFTOVER}`;

const PASS = `${IN_RANGE}
    AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($7::bigint, $8::bigint, $9::bigint, $10::bigint)`;

/** The coin's launcher selling it after somebody else became its dev. */
const LAUNCHER_SALE = `a.kind = 'trade_sell' AND COALESCE(a.actor = roles.launcher, false) AND NOT ${isDev("a.actor")}`;
/** The coin's dev, or its launcher, selling it. */
const DEV_SALE = `a.kind = 'trade_sell' AND COALESCE(a.actor IN (roles.dev, roles.launcher), false)`;

/**
 * Trades of one pass as events: after the cursor, up to the batch end, never
 * past the watermark, of Blast coins only. The data is `notify-curve-trades`'
 * shape (`usd`, `side`; `fanOut` adds `wallet`), so a curve trade reads the
 * same whichever step wrote it.
 */
function tradeEvents(columns: string, where: string): string {
  return `
  SELECT 'follow:' || a.activity_id AS source_key, 'follow' AS kind, coin.launch_id, coin.presale_id, a.coin_type, a.actor,
    a.timestamp_ms AS occurred_at_ms,
    jsonb_strip_nulls(jsonb_build_object('usd', trim_scale(${tradeUsdSql("a")})::text,
      'side', CASE WHEN a.kind = 'trade_sell' THEN 'sell' ELSE 'buy' END,
      'dex', CASE WHEN a.venue IS DISTINCT FROM 'blast_curve' THEN true END,
      ${devFlag("a.actor")}, 'launcher', CASE WHEN ${LAUNCHER_SALE} THEN true END)) AS data,
    'a:' || a.activity_id AS entry_id, ${isDev("a.actor")} OR ${DEV_SALE} AS coin_news${columns}
  FROM ${COIN_TRADE}
  ${ROLES}
  WHERE ${PASS} AND ${where}`;
}

/** Every trade but the devs' sales: to the actor's followers, and a dev's buys to the coin's. */
const TRADE_EVENTS = tradeEvents("", `NOT (${DEV_SALE})`);

/**
 * The pass's sales by devs, numbered within their coin (`position`), with the
 * atoms worth `SMALL_TRADE_USD` at the sale's price (`holder_min`).
 */
const DEV_SALE_EVENTS = tradeEvents(`,
    CASE WHEN a.coin_amount > 0 THEN a.coin_amount * ${SMALL_TRADE_USD} / ${tradeUsdSql("a")} END AS holder_min,
    row_number() OVER (PARTITION BY a.coin_type ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part) AS position,
    a.checkpoint, a.tx_slot, a.event_slot, a.part`,
  `${DEV_SALE} AND NOT ${tradeUnderUsdSql("a", `${DEV_SALE_MIN_USD}::numeric`)}`);

const DEV_SALES = `
  SELECT s.position::int AS position, s.checkpoint::text AS c, s.tx_slot AS t, s.event_slot AS e, s.part AS p, s.occurred_at_ms::text AS ts
  FROM (${DEV_SALE_EVENTS}) s
  ORDER BY s.checkpoint, s.tx_slot, s.event_slot, s.part`;

/** The `batchSize`-th trade after the cursor, if there are that many before the watermark. */
const BATCH_END = `
  SELECT a.checkpoint::text AS c, a.tx_slot AS t, a.event_slot AS e, a.part AS p, a.timestamp_ms::text AS ts
  FROM ${COIN_TRADE}
  WHERE ${IN_RANGE}
  ORDER BY a.checkpoint, a.tx_slot, a.event_slot, a.part
  OFFSET $7::int - 1 LIMIT 1`;

const INSERT = `INSERT INTO social_notifications (account_id, kind, source_key, launch_id, presale_id, actor_account_id, entry_id, occurred_at_ms, data)`;
const DEDUPE = "ON CONFLICT (account_id, source_key) DO NOTHING";

/**
 * Who holds the coins sold (`events`, one sale a coin): each coin's holders are
 * one index range of balances, and only a wallet that holds enough has its
 * owner looked up.
 */
const HOLDERS = `, holders AS MATERIALIZED (
    SELECT DISTINCT e.coin_type, holder.account_id
    FROM events e
    JOIN chain_read_v1.coin_balances held ON held.coin_type = e.coin_type AND held.balance >= e.holder_min
    CROSS JOIN LATERAL (SELECT o.account_id FROM social_wallet_owners o WHERE o.address = held.owner OFFSET 0) holder
  )`;
const HOLDERS_OF_EVENT = `
    UNION
    SELECT h.account_id FROM holders h WHERE h.coin_type = e.coin_type`;

/** What a row is about: its launch, or its presale. */
const COIN_KEY = (row: string) => `COALESCE(${row}.launch_id, ${row}.presale_id)`;

/**
 * Who heard of a sale by the coin's dev in the `DEV_SALE_QUIET_MS` before this
 * one, unless this one is at least twice as large. Those they heard of in that
 * time each doubled the one before, so checking all of them is checking the
 * last. Read once a sale, from the hour's notifications
 * (`social_notifications_retention_idx`), and hashed for its recipients.
 */
const HEARD = `, heard AS MATERIALIZED (
    SELECT ${COIN_KEY("e")} AS coin_key, told.account_id
    FROM events e
    CROSS JOIN LATERAL (
      SELECT n.account_id, ${COIN_KEY("n")} AS coin_key, n.data FROM social_notifications n
      WHERE n.occurred_at_ms > e.occurred_at_ms - ${DEV_SALE_QUIET_MS} AND n.occurred_at_ms <= e.occurred_at_ms AND n.kind = 'follow'
      OFFSET 0) told
    WHERE told.coin_key = ${COIN_KEY("e")} AND told.data ?| ARRAY['dev', 'launcher'] AND told.data->>'side' = 'sell'
      AND NOT COALESCE((e.data->>'usd')::numeric >= 2 * (told.data->>'usd')::numeric, false)
  )`;
const NOT_HEARD = `
    AND (${COIN_KEY("e")}, r.account_id) NOT IN (SELECT h.coin_key, h.account_id FROM heard h)`;

/**
 * One event set to its recipients, as one insert. `events` yields
 * `(source_key, kind, launch_id, presale_id, coin_type, actor, occurred_at_ms, data,
 * entry_id, coin_news)`, one row per event.
 *
 * The events and their distinct actor wallets are materialized once; each
 * wallet's owner and the time the naming rule starts naming it are resolved
 * once (`walletNamingSql`), and an event names its actor (`actor_account_id`)
 * when its time is at or after that. Its recipients are one set: the named
 * actor's followers (`social_follows_target_idx`) and, when it is the coin's
 * news, the coin's followers (`social_watchlist_presale_idx`, which keys a
 * curve coin by its type and a presale by its id; a presale followed from the
 * older button is in `social_follows`). `UNION` makes somebody who follows both one
 * recipient, and the `(account_id, source_key)` key makes a later pass, or a
 * second step's insert of the same event, add nothing. Whoever owns the
 * actor's wallet (`acting`, looked up once per wallet, not per recipient) is
 * never a recipient. The acting `wallet` goes in `data`, which the reads
 * check against the named account (`STILL_NAMED`). Both kinds of follow
 * answer to the one switch, `people_you_follow`, and so do holders.
 *
 * With `devSales`, `events` is one sale by its dev a coin, with one more
 * column, `holder_min`: the atoms a wallet must hold for its account to hear of
 * the sale as a holder, null when that is unknown. Those who just heard of
 * another (`HEARD`) are left out.
 */
function fanOut(events: string, devSales = false): string {
  return `${INSERT}
  WITH events (source_key, kind, launch_id, presale_id, coin_type, actor, occurred_at_ms, data, entry_id, coin_news${devSales ? ", holder_min" : ""}) AS MATERIALIZED (${events}
  )${devSales ? HOLDERS + HEARD : ""}, wallets AS MATERIALIZED (
    SELECT w.actor, n.account_id, n.named_from_ms
    FROM (SELECT DISTINCT actor FROM events WHERE actor IS NOT NULL) AS w
    CROSS JOIN LATERAL ${walletNamingSql("w.actor")} AS n
  ), acting AS MATERIALIZED (
    SELECT w.actor, o.account_id
    FROM (SELECT DISTINCT actor FROM events WHERE actor IS NOT NULL) AS w
    CROSS JOIN LATERAL (SELECT o.account_id FROM social_wallet_owners o WHERE o.address = w.actor OFFSET 0) AS o
  ), named AS MATERIALIZED (
    SELECT e.source_key, e.kind, e.launch_id, e.presale_id, e.coin_type, e.actor, e.occurred_at_ms, e.data, e.entry_id, e.coin_news,
      w.account_id AS owner_id
    FROM events e
    LEFT JOIN wallets w ON w.actor = e.actor AND e.occurred_at_ms >= w.named_from_ms
  )
  SELECT r.account_id, e.kind, e.source_key, e.launch_id, e.presale_id, e.owner_id, e.entry_id, e.occurred_at_ms,
    e.data || jsonb_strip_nulls(jsonb_build_object('wallet', e.actor))
  FROM named e
  CROSS JOIN LATERAL (
    SELECT f.follower_account_id AS account_id FROM social_follows f
    WHERE e.owner_id IS NOT NULL AND f.target_kind = 'account' AND f.target_id = e.owner_id::text
    UNION
    SELECT w.account_id FROM social_watchlist w WHERE e.coin_news AND w.presale_id IN (e.coin_type, e.presale_id)
    UNION
    SELECT f.follower_account_id FROM social_follows f WHERE e.coin_news AND f.target_kind = 'presale' AND f.target_id = e.presale_id${devSales ? HOLDERS_OF_EVENT : ""}
  ) AS r
  LEFT JOIN social_notification_preferences pref ON pref.account_id = r.account_id
  WHERE COALESCE(pref.people_you_follow, true)
    AND (e.owner_id IS NULL OR r.account_id <> e.owner_id)
    AND NOT EXISTS (SELECT 1 FROM acting mine WHERE mine.actor = e.actor AND mine.account_id = r.account_id)${devSales ? NOT_HEARD : ""}
  ${DEDUPE}`;
}

const TRADE_INSERT = fanOut(TRADE_EVENTS);

/** The `$11`-th sale of each coin by its dev in the pass, to those it is news to. */
const DEV_SALE_INSERT = fanOut(`
  SELECT s.source_key, s.kind, s.launch_id, s.presale_id, s.coin_type, s.actor, s.occurred_at_ms, s.data, s.entry_id, s.coin_news, s.holder_min
  FROM (${DEV_SALE_EVENTS}) s WHERE s.position = $11::int`, true);

/**
 * A graduation to the coin's followers, by the graduation job's own rule,
 * time and data (`curve-notifications.ts`): the coin's first pool that is not
 * its curve, appearing inside (`$1`, `$2`] for a migrated curve, keyed
 * `graduated:<launch>` like the buyers' rows, under the `funded` switch. A
 * presale's start of trading is `notify-lifecycle`'s (`generate.ts`).
 */
const GRADUATED_INSERT = `${INSERT}
  SELECT w.account_id, 'graduated', 'graduated:' || g.launch_id, g.launch_id, NULL, NULL, NULL, g.created_at_ms, jsonb_build_object('venue', g.venue)
  FROM (
    SELECT DISTINCT ON (curve.pool_id) curve.pool_id AS launch_id, dex.coin_type, dex.created_at_ms, dex.venue
    FROM chain_read_v1.pools dex
    JOIN chain_read_v1.pools curve ON curve.coin_type = dex.coin_type AND curve.venue = 'blast_curve'
    WHERE dex.venue <> 'blast_curve' AND curve.lifecycle = 'migrated' AND ${LAUNCH_ID}
      AND dex.created_checkpoint > $1::bigint AND dex.created_checkpoint <= $2::bigint
      AND NOT EXISTS (
        SELECT 1 FROM chain_read_v1.pools earlier
        WHERE earlier.coin_type = dex.coin_type AND earlier.venue <> 'blast_curve'
          AND earlier.created_checkpoint < dex.created_checkpoint)
    ORDER BY curve.pool_id, dex.created_checkpoint, dex.pool_key
  ) AS g
  JOIN social_watchlist w ON w.presale_id = g.coin_type
  LEFT JOIN social_notification_preferences pref ON pref.account_id = w.account_id
  WHERE COALESCE(pref.funded, true)
  ${DEDUPE}`;

/** A Blast coin and its roles, for an event that names the coin by type (`coinType`). */
function coinOf(coinType: string, coins = BLAST_COINS): string {
  return `JOIN ${coins} coin ON coin.coin_type = ${coinType}
  ${ROLES}`;
}

/** Curves created inside (`$1`, `$2`]: their launcher launched a coin. Nobody follows the coin yet. */
const LAUNCH_EVENTS = `
  SELECT 'launch:' || curve.pool_id, 'follow', curve.pool_id, NULL::text, curve.coin_type, c.launcher, curve.created_at_ms,
    jsonb_build_object('action', 'launch', 'dev', true), NULL::text, false
  FROM chain_read_v1.pools curve
  JOIN chain_read_v1.coins c ON c.coin_type = curve.coin_type
  WHERE curve.venue = 'blast_curve' AND ${LAUNCH_ID}
    AND curve.created_checkpoint > $1::bigint AND curve.created_checkpoint <= $2::bigint`;

/**
 * A launchpad event of type `name` inside (`$1`, `$2`], of package `$3`, from
 * the transactions' native evidence, with its curve's coin: the event's first
 * type argument (`Event<Meme, Quote>`). Only the defining module can emit an
 * event type, so matching the launchpad's package rules out look-alikes. `ev`
 * is the event and `e` its transaction.
 */
function launchpadEvents(name: string, joins = ""): string {
  return `chain_read_v1.transaction_evidence e
  CROSS JOIN LATERAL jsonb_array_elements(e.events) AS ev
  ${coinOf("substring(ev->>'eventType' from '<([^,<>]+)')", CURVE_COINS)}
  ${joins}
  WHERE e.checkpoint > $1::bigint AND e.checkpoint <= $2::bigint AND e.success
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
  SELECT 'creator_fees:' || e.digest || ':' || coin.coin_key, 'follow', coin.launch_id, coin.presale_id, coin.coin_type, e.sender, e.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'creator_fees', 'q', ${bcsU64(40)},
      'qd', q.decimals, 'qs', q.symbol, ${devFlag("e.sender")})),
    NULL::text, true
  FROM ${launchpadEvents("CreatorFeesClaimed", `JOIN chain_read_v1.pools curve ON curve.pool_key = 'blast_curve:' || coin.launch_id
  LEFT JOIN chain_read_v1.coin_metadata q ON q.coin_type = curve.quote_type`)}`;

/**
 * The launchpad's `CreatorCapsClaimed<Meme, Quote>`: an account creator
 * claimed the launch's creator caps. Its sender is the dev from here on.
 */
const CREATOR_CAPS_EVENTS = `
  SELECT 'creator_caps:' || e.digest || ':' || coin.coin_key, 'follow', coin.launch_id, coin.presale_id, coin.coin_type, e.sender, e.timestamp_ms,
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
  SELECT 'vest:' || s.schedule_id, 'follow', coin.launch_id, coin.presale_id, s.coin_type, s.creator, s.created_timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'vest', 'm', s.total::text, 'md', s.coin_decimals, ${devFlag("s.creator")})),
    NULL::text, ${isDev("s.creator")}
  FROM chain_read_v1.utility_vesting_schedules s
  ${coinOf("s.coin_type")}
  WHERE s.created_checkpoint > $1::bigint AND s.created_checkpoint <= $2::bigint
  UNION ALL
  SELECT 'vest_claim:' || v.checkpoint || ':' || v.tx_slot || ':' || v.event_slot, 'follow', coin.launch_id, coin.presale_id, s.coin_type,
    s.beneficiary, v.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', 'vest_claim', 'm', v.payload->>'amount', 'md', s.coin_decimals, ${devFlag("s.beneficiary")})),
    NULL::text, ${isDev("s.beneficiary")}
  FROM chain_read_v1.utility_vesting_events v
  JOIN chain_read_v1.utility_vesting_schedules s ON s.schedule_id = v.schedule_id
  ${coinOf("s.coin_type")}
  WHERE v.kind = 'claimed' AND v.checkpoint > $1::bigint AND v.checkpoint <= $2::bigint`;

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
  SELECT CASE WHEN g.recipients > 1 THEN 'airdrop:' ELSE 'transfer:' END || g.digest || ':' || coin.coin_key,
    'follow', coin.launch_id, coin.presale_id, g.coin_type, g.owner, g.timestamp_ms,
    jsonb_strip_nulls(jsonb_build_object('action', CASE WHEN g.recipients > 1 THEN 'airdrop' ELSE 'transfer' END,
      'm', g.sent::text, 'md', COALESCE(coin.sale_decimals, c.decimals), 'n', g.recipients, ${devFlag("g.owner")})),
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
  LEFT JOIN chain_read_v1.coins c ON c.coin_type = g.coin_type
  WHERE NOT EXISTS (SELECT 1 FROM chain_read_v1.utility_vesting_schedules s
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

const written = (result: { rowCount: number | null }) => result.rowCount ?? 0;

const TRADE_CURSOR = "notify-coin-trades";
const cursorOf = ({ c, t, e, p, ts }: ActivityRow): ActivityCursor => ({ c: Number(c), t, e, p, ts: Number(ts) });

async function tradeStep(
  tx: ModuleTransaction<"social">,
  bounds: SocialWorkerBounds,
  config: CoinActionStepsConfig,
): Promise<SocialWorkerStepReport> {
  const cursor = await readStepCursor<ActivityCursor>(tx, TRADE_CURSOR);
  const atBound: ActivityCursor = { c: bounds.checkpoint, t: SLOT_MAX, e: SLOT_MAX, p: SLOT_MAX, ts: bounds.timestampMs };
  if (cursor === null) {
    await writeStepCursor(tx, TRADE_CURSOR, atBound);
    return {};
  }
  if (cursor.c > bounds.checkpoint) return {};
  if (cursor.c === bounds.checkpoint && cursor.t === SLOT_MAX && cursor.e === SLOT_MAX && cursor.p === SLOT_MAX) return {};
  const from = [cursor.ts, bounds.checkpoint, cursor.c, cursor.t, cursor.e, cursor.p] as const;
  const { rows } = await tx.read<ActivityRow>(BATCH_END, [...from, config.batchSize]);
  let end = rows[0] ? cursorOf(rows[0]) : atBound;
  const { rows: sales } = await tx.read<ActivityRow & { position: number }>(DEV_SALES, [...from, end.c, end.t, end.e, end.p]);
  const lastSale = sales.find((sale) => sale.position === DEV_SALES_A_PASS);
  if (lastSale) end = cursorOf(lastSale);
  const pass = [...from, end.c, end.t, end.e, end.p];
  let total = written(await tx.write("social_notifications", TRADE_INSERT, pass));
  const positions = lastSale ? DEV_SALES_A_PASS : Math.max(0, ...sales.map((sale) => sale.position));
  for (let position = 1; position <= positions; position += 1) {
    total += written(await tx.write("social_notifications", DEV_SALE_INSERT, [...pass, position]));
  }
  await writeStepCursor(tx, TRADE_CURSOR, end);
  return { notifications_written: total };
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

for (const statement of [BATCH_END, TRADE_INSERT, DEV_SALES, DEV_SALE_INSERT, GRADUATED_INSERT, LAUNCH_INSERT, CREATOR_INSERT, VESTING_INSERT, VESTING_HIGH,
  TRANSFER_INSERT, TRANSFER_HIGH]) {
  assertChainReadThroughViews(statement);
}

/** The coin action steps, in pass order. */
export function coinActionSteps(config: CoinActionStepsConfig): readonly SocialWorkerStep[] {
  const launchInserts = [
    { sql: LAUNCH_INSERT },
    ...(config.launchpadPackage === null ? [] : [{ sql: CREATOR_INSERT, parameters: [config.launchpadPackage] }]),
  ];
  const network = [config.network];
  return Object.freeze([
    // Trades and pools are the market pipeline's, so its watermark bounds both reads. A step
    // that asks which coins began as a presale also waits for the presale pipeline.
    { name: "notify-coin-trades", pipeline: "market", requiredPipelines: ["market", "presale"], run: (tx, bounds) => tradeStep(tx, bounds!, config) },
    { name: "notify-coin-graduations", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-coin-graduations", bounds!, [{ sql: GRADUATED_INSERT }]) },
    { name: "notify-launch-actions", pipeline: "market", run: (tx, bounds) => rangeStep(tx, "notify-launch-actions", bounds!, launchInserts) },
    // Vesting and receipts have their own projections: each step stops at what they cover.
    { name: "notify-vesting", pipeline: "market", requiredPipelines: ["market", "presale"], run: (tx, bounds) => rangeStep(tx, "notify-vesting", bounds!, [{ sql: VESTING_INSERT }], { sql: VESTING_HIGH, parameters: network }) },
    ...(config.notifyTransfers
      ? [{ name: "notify-transfers", pipeline: "market", requiredPipelines: ["market", "presale"], run: (tx, bounds) => rangeStep(tx, "notify-transfers", bounds!, [{ sql: TRANSFER_INSERT }], { sql: TRANSFER_HIGH, parameters: network }) }] satisfies SocialWorkerStep[]
      : []),
  ] satisfies SocialWorkerStep[]);
}

/** The steps' statements, for EXPLAIN checks. */
export const COIN_ACTION_STATEMENTS = Object.freeze({
  batchEnd: BATCH_END,
  trades: TRADE_INSERT,
  devSales: DEV_SALES,
  devSaleInsert: DEV_SALE_INSERT,
  graduated: GRADUATED_INSERT,
  launch: LAUNCH_INSERT,
  creator: CREATOR_INSERT,
  vesting: VESTING_INSERT,
  vestingHigh: VESTING_HIGH,
  transfers: TRANSFER_INSERT,
  transfersHigh: TRANSFER_HIGH,
});
