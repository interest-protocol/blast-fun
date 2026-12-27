import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  ACCOUNT_BLOCK_LIMIT,
  COIN_MESSAGE_STRANGERS_PER_DAY,
  COIN_MESSAGES_PER_DAY,
  COIN_MESSAGES_UNREAD_MAX,
  type CoinMessageBox,
  type CoinMessagePerson,
  type CoinMessageSent,
  type CoinMessagesPage,
  type CoinMessageUnread,
} from "@blast/core/modules/social/contracts/coin-messages.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import { unfollow } from "../follows/store.ts";
import { savedCoinExists } from "../watchlist/store.ts";

type Social = ModuleTransaction<"social">;

/** Whether `reader` follows `other`, accepted their messages or once wrote to them: only then is `other` not a stranger. */
const knows = (reader: string, other: string) => `(
  EXISTS (SELECT 1 FROM social_follows f
    WHERE f.follower_account_id = ${reader} AND f.target_kind = 'account' AND f.target_id = ${other}::text)
  OR EXISTS (SELECT 1 FROM social_coin_messages s
    WHERE s.sender_account_id = ${reader} AND s.recipient_account_id = ${other})
  OR EXISTS (SELECT 1 FROM social_coin_messages a
    WHERE a.sender_account_id = ${other} AND a.recipient_account_id = ${reader} AND a.accepted_at IS NOT NULL))`;

/** `$1`'s messages that they have not removed, from people who still exist and whom they have not blocked. */
const RECEIVED = `
  FROM social_coin_messages m
  JOIN social_account_identities i ON i.account_id = m.sender_account_id
  WHERE m.recipient_account_id = $1 AND m.dismissed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM social_account_blocks b
      WHERE b.blocker_account_id = $1 AND b.blocked_account_id = m.sender_account_id)`;

/** The unread numbers look at this many of the newest unread messages, so a flooded account stays cheap to poll. */
const UNREAD_SCAN_MAX = 1_000;

export type CoinMessageCursor = Readonly<{ atUs: string; messageId: string }>;
export type CoinMessageQuery = Readonly<{ box: CoinMessageBox; limit: number; cursor: CoinMessageCursor | null }>;

export function encodeCoinMessageCursor(cursor: CoinMessageCursor): string {
  return Buffer.from(JSON.stringify([cursor.atUs, cursor.messageId])).toString("base64url");
}

type MessageRow = CoinMessagePerson & Readonly<{ message_id: string; coin_key: string; note: string | null; sent_market_cap_usd: string | null; at_us: string; read: boolean }>;

export async function readCoinMessages(db: ReadableDatabase, accountId: string, query: CoinMessageQuery): Promise<CoinMessagesPage> {
  const { rows } = await db.read<MessageRow>(
    `SELECT m.message_id::text AS message_id, m.coin_key, m.note, round(m.sent_market_cap_usd, 2)::text AS sent_market_cap_usd, m.read_at IS NOT NULL AS read,
       (extract(epoch FROM m.created_at) * 1000000)::bigint::text AS at_us,
       i.callsign, i.display_name, i.avatar_url, i.verified
     ${RECEIVED}
       AND ${knows("$1::uuid", "m.sender_account_id")} = $2
       AND ($3::bigint IS NULL OR (m.created_at, m.message_id) < (timestamptz 'epoch' + $3::bigint * interval '1 microsecond', $4::uuid))
     ORDER BY m.created_at DESC, m.message_id DESC
     LIMIT $5`,
    [accountId, query.box === "inbox", query.cursor?.atUs ?? null, query.cursor?.messageId ?? null, query.limit + 1],
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    messages: page.map((row) => ({
      message_id: row.message_id,
      from: { callsign: row.callsign, display_name: row.display_name, avatar_url: row.avatar_url, verified: row.verified },
      coin_key: row.coin_key,
      note: row.note,
      sent_market_cap_usd: row.sent_market_cap_usd,
      at_ms: Math.floor(Number(row.at_us) / 1_000),
      read: row.read,
    })),
    next_cursor: rows.length > query.limit && last ? encodeCoinMessageCursor({ atUs: last.at_us, messageId: last.message_id }) : null,
  };
}

export async function readCoinMessageUnread(db: ReadableDatabase, accountId: string): Promise<CoinMessageUnread> {
  const { rows } = await db.read<CoinMessageUnread>(
    `SELECT LEAST(count(*) FILTER (WHERE known), $2)::int AS unread, LEAST(count(*) FILTER (WHERE NOT known), $2)::int AS unread_requests
     FROM (SELECT ${knows("$1::uuid", "m.sender_account_id")} AS known ${RECEIVED} AND m.read_at IS NULL
       ORDER BY m.created_at DESC LIMIT ${UNREAD_SCAN_MAX}) newest`,
    [accountId, COIN_MESSAGES_UNREAD_MAX],
  );
  return rows[0]!;
}

/** The coin's market cap now, null when unknown, and whether it is another launchpad's: null when that could not be read. */
export type SentCoin = Readonly<{ marketCapUsd: string | null; onPad: boolean | null }>;

export type NewCoinMessage = Readonly<{ messageId: string; senderId: string; recipientId: string | null; coinKey: string; note: string | null; coin: SentCoin }>;

/**
 * Stores one message, or answers the one already stored under its id. The sender's account row is locked first, so
 * one account's sends count one at a time and the limits hold. A person the recipient blocked gets the same answers as
 * anyone else, but their message is stored as removed, so it never shows, also after an unblock. `recipientId` is null
 * when nobody holds the callsign (any more): a repeated send still finds its message. The market cap is the first send's.
 */
export async function sendCoinMessage(social: Social, message: NewCoinMessage): Promise<CoinMessageSent & { created: boolean }> {
  const { messageId, senderId, recipientId, coinKey, note, coin } = message;
  await lockSocialAccount(social, senderId);
  const stored = (await social.read<{ same: boolean; at_ms: string }>(
    `SELECT sender_account_id = $2 AND recipient_account_id = COALESCE($3::uuid, recipient_account_id) AND coin_key = $4 AND note IS NOT DISTINCT FROM $5 AS same,
       floor(extract(epoch FROM created_at) * 1000)::bigint::text AS at_ms
     FROM social_coin_messages WHERE message_id = $1`,
    [messageId, senderId, recipientId, coinKey, note],
  )).rows[0];
  if (stored) {
    if (!stored.same) throw new SocialRouteError("message_conflict");
    return { message_id: messageId, at_ms: Number(stored.at_ms), created: false };
  }
  if (recipientId === null) throw new SocialRouteError("not_found");
  if (!coin.onPad && !(await savedCoinExists(social, coinKey))) throw new SocialRouteError(coin.onPad === null ? "service_unavailable" : "not_found");

  const { rows } = await social.read<{ blocking: boolean; blocked: boolean; known: boolean; written: boolean; today: number; strangers: number }>(
    `SELECT
       EXISTS (SELECT 1 FROM social_account_blocks WHERE blocker_account_id = $1 AND blocked_account_id = $2) AS blocking,
       EXISTS (SELECT 1 FROM social_account_blocks WHERE blocker_account_id = $2 AND blocked_account_id = $1) AS blocked,
       ${knows("$2::uuid", "$1::uuid")} AS known,
       EXISTS (SELECT 1 FROM social_coin_messages WHERE sender_account_id = $1 AND recipient_account_id = $2) AS written,
       (SELECT count(*)::int FROM social_coin_messages
         WHERE sender_account_id = $1 AND created_at > now() - interval '24 hours') AS today,
       (SELECT count(DISTINCT m.recipient_account_id)::int FROM social_coin_messages m
         WHERE m.sender_account_id = $1 AND m.created_at > now() - interval '24 hours'
           AND NOT ${knows("m.recipient_account_id", "$1::uuid")}) AS strangers`,
    [senderId, recipientId],
  );
  const state = rows[0]!;
  if (state.blocking) throw new SocialRouteError("message_blocked");
  if (!state.known && state.written) throw new SocialRouteError("message_refused");
  if (state.today >= COIN_MESSAGES_PER_DAY || (!state.known && state.strangers >= COIN_MESSAGE_STRANGERS_PER_DAY)) {
    throw new SocialRouteError("message_limit");
  }
  const inserted = await social.write<{ at_ms: string }>(
    "social_coin_messages",
    `INSERT INTO social_coin_messages (message_id, sender_account_id, recipient_account_id, coin_key, note, sent_market_cap_usd, created_at, dismissed_at)
     VALUES ($1, $2, $3, $4, $5, $7, clock_timestamp(), CASE WHEN $6 THEN clock_timestamp() END) ON CONFLICT (message_id) DO NOTHING
     RETURNING floor(extract(epoch FROM created_at) * 1000)::bigint::text AS at_ms`,
    [messageId, senderId, recipientId, coinKey, note, state.blocked, coin.marketCapUsd],
  );
  // Another account stored this id between the read and the insert.
  if (!inserted.rows[0]) throw new SocialRouteError("message_conflict");
  return { message_id: messageId, at_ms: Number(inserted.rows[0].at_ms), created: true };
}

/** Ids that are not the reader's own are passed over. */
export async function markCoinMessagesRead(social: Social, accountId: string, messageIds: readonly string[]): Promise<void> {
  await social.write(
    "social_coin_messages",
    "UPDATE social_coin_messages SET read_at = now() WHERE recipient_account_id = $1 AND message_id = ANY($2::uuid[]) AND read_at IS NULL",
    [accountId, messageIds],
  );
}

/** Accepts everything `senderId` wrote and will write. The sender is not told. */
export async function acceptCoinMessages(social: Social, accountId: string, senderId: string): Promise<void> {
  const { rowCount } = await social.write(
    "social_coin_messages",
    "UPDATE social_coin_messages SET accepted_at = COALESCE(accepted_at, now()) WHERE sender_account_id = $2 AND recipient_account_id = $1",
    [accountId, senderId],
  );
  if (!rowCount) throw new SocialRouteError("not_found");
}

export async function dismissCoinMessage(social: Social, accountId: string, messageId: string): Promise<void> {
  await social.write(
    "social_coin_messages",
    "UPDATE social_coin_messages SET dismissed_at = now() WHERE recipient_account_id = $1 AND message_id = $2 AND dismissed_at IS NULL",
    [accountId, messageId],
  );
}

/** Blocks `blockedId`, idempotently, and lets go of the blocker's follow. The blocked person is not told. */
export async function blockAccount(social: Social, blockerId: string, blockedId: string): Promise<void> {
  await lockSocialAccount(social, blockerId);
  const { rows } = await social.read<{ total: number }>(
    `SELECT count(*)::int AS total FROM social_account_blocks b JOIN social_account_identities i ON i.account_id = b.blocked_account_id
     WHERE b.blocker_account_id = $1 AND b.blocked_account_id <> $2`,
    [blockerId, blockedId],
  );
  if (rows[0]!.total >= ACCOUNT_BLOCK_LIMIT) throw new SocialRouteError("block_limit");
  await social.write(
    "social_account_blocks",
    "INSERT INTO social_account_blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [blockerId, blockedId],
  );
  await unfollow(social, blockerId, "account", blockedId);
}

export async function unblockAccount(social: Social, blockerId: string, blockedId: string): Promise<void> {
  await social.write(
    "social_account_blocks",
    "DELETE FROM social_account_blocks WHERE blocker_account_id = $1 AND blocked_account_id = $2",
    [blockerId, blockedId],
  );
}

export async function readAccountBlocks(db: ReadableDatabase, blockerId: string): Promise<readonly CoinMessagePerson[]> {
  const { rows } = await db.read<CoinMessagePerson>(
    `SELECT i.callsign, i.display_name, i.avatar_url, i.verified
     FROM social_account_blocks b JOIN social_account_identities i ON i.account_id = b.blocked_account_id
     WHERE b.blocker_account_id = $1 ORDER BY b.created_at DESC, i.callsign`,
    [blockerId],
  );
  return rows;
}

export type AccountReport = Readonly<{ reporterId: string; reportedId: string; messageId: string | null; reason: string | null }>;

/** Stores a report once; the first one's reason stands. A message can be reported only by the person who got it. */
export async function reportAccount(social: Social, report: AccountReport): Promise<{ created: boolean }> {
  const { reporterId, reportedId, messageId, reason } = report;
  if (messageId !== null) {
    const { rowCount } = await social.read(
      "SELECT 1 FROM social_coin_messages WHERE message_id = $1 AND sender_account_id = $2 AND recipient_account_id = $3",
      [messageId, reportedId, reporterId],
    );
    if (!rowCount) throw new SocialRouteError("not_found");
  }
  const { rowCount } = await social.write(
    "social_account_reports",
    `INSERT INTO social_account_reports (reporter_account_id, reported_account_id, message_id, reason)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [reporterId, reportedId, messageId, reason],
  );
  return { created: rowCount === 1 };
}
