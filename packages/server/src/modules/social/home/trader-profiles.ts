import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { traderProfileKey, type TraderProfile, type TraderProfileRequest, type TraderProfiles } from "@blast/core/modules/social/contracts/trader-profiles.ts";

/** Public identities only, named at each trade's time; one bounded indexed lookup. */
export async function readTraderProfiles(db: ReadableDatabase, traders: readonly TraderProfileRequest[]): Promise<TraderProfiles> {
  const { rows } = await db.read<{ address: string; timestamp_ms: string; callsign: string | null; avatar_url: string | null }>(`
    SELECT * FROM (WITH requested AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(address text, timestamp_ms bigint)
    ), named AS MATERIALIZED (
      ${namedWalletsOfSql("ARRAY(SELECT r.address FROM requested r)")}
    )
    SELECT r.address, r.timestamp_ms::text, p.callsign, p.avatar_url
    FROM requested r
    LEFT JOIN LATERAL (
      SELECT i.callsign, i.avatar_url
      FROM named n JOIN social_account_identities i ON i.account_id = n.account_id
      WHERE n.address = r.address AND n.named_from_ms <= r.timestamp_ms
      ORDER BY n.named_from_ms DESC, i.account_id
      LIMIT 1
    ) p ON true) AS profiles`, [JSON.stringify(traders.map(({ address, timestampMs }) => ({ address, timestamp_ms: timestampMs })))]);
  return Object.fromEntries(rows.map((row) => [
    traderProfileKey({ address: row.address, timestampMs: Number(row.timestamp_ms) }),
    row.callsign ? { callsign: row.callsign, avatarUrl: row.avatar_url } : null,
  ]));
}

/** $1..$4 one activity row by its primary key: who made that trade, and when they made it. */
const TRADE_ACTOR_SQL = `SELECT a.actor, a.timestamp_ms::text AS timestamp_ms
  FROM chain_read_v1.activity a
  WHERE a.checkpoint = $1::bigint AND a.tx_slot = $2::bigint AND a.event_slot = $3::bigint AND a.part = $4::bigint`;
assertChainReadThroughViews(TRADE_ACTOR_SQL);

/**
 * Who made one trade, for the live tape. `null` when the trade is unknown or nothing names its actor.
 *
 * The trade decides both the wallet and the moment, so the naming rule is applied at the trade's own
 * time without a caller saying when that was. Two indexed reads: the row, then the same naming lookup
 * the batch above uses, so there is one rule and one query to keep right.
 */
export async function readTradeTrader(db: ReadableDatabase, activityId: string): Promise<TraderProfile | null> {
  const key = activityId.split(":");
  const { rows } = await db.read<{ actor: string; timestamp_ms: string }>(TRADE_ACTOR_SQL, key);
  const row = rows[0];
  if (!row) return null;
  const trader: TraderProfileRequest = { address: row.actor, timestampMs: Number(row.timestamp_ms) };
  const profiles = await readTraderProfiles(db, [trader]);
  return profiles[traderProfileKey(trader)] ?? null;
}
