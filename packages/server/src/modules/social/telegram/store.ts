import { createHash, randomBytes, randomUUID } from "node:crypto";

import { DatabaseError, type Pool } from "pg";

import { autocommitRead, autocommitWrite, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { RevocationClient } from "./agent-client.ts";
import { telegramWalletMemberSql } from "./membership.ts";

export type TelegramLink = Readonly<{
  accountId: string;
  address: string;
  telegramId: string;
  grantId: string;
  linkedAtMs: number;
}>;

type RevocableGrant = Pick<TelegramLink, "grantId" | "linkedAtMs">;

export interface TelegramStore {
  start(accountId: string, address: string): Promise<string>;
  issueCode(challenge: string, telegramId: string): Promise<string | null>;
  confirm(accountId: string, address: string, challenge: string, code: string): Promise<boolean>;
  byAccount(accountId: string): Promise<TelegramLink | null>;
  bySender(telegramId: string): Promise<TelegramLink | null>;
  bySenderForRevocation(telegramId: string): Promise<RevocableGrant | null>;
  cancelPending(accountId: string, challenge: string): Promise<boolean>;
  revoke(grantId: string): Promise<boolean>;
  claim(updateId: number): Promise<boolean>;
  cleanup(): Promise<void>;
  retryRevocations(limit: number): Promise<void>;
}

const hash = (challenge: string) => createHash("sha256").update(challenge).digest("hex");
const GRANT = `l.grant_id AS "grantId", floor(extract(epoch FROM l.linked_at) * 1000)::float8 AS "linkedAtMs"`;
const LINK = `l.account_id AS "accountId", l.address, l.telegram_id AS "telegramId", ${GRANT}`;
const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");

/**
 * The owner starts a challenge on the web. The bot delivers a random code
 * to the first private sender who presents it. Only the authenticated owner
 * returning that code can activate the read grant.
 * A single slot per bot/account means a restart replaces the pending request,
 * never an active link. A late revoke names the old grant and cannot affect a
 * later link, even when both identities are the same.
 */
export function createTelegramStore(pool: Pool, botId: string, agent?: RevocationClient): TelegramStore {
  async function clear(grant: string) {
    // The link deletion already committed. Only a positive acknowledgement
    // retires the retry, even if the Worker processed a timed-out request.
    if (!agent) return;
    try {
      if (await agent.revoke(grant)) {
        await autocommitWrite(pool, "social", "social_telegram_revocations",
          "DELETE FROM social_telegram_revocations WHERE bot_id = $1 AND grant_id = $2", [botId, grant]);
        return;
      }
    } catch {
      // Never expose provider errors or turn a committed disconnect into an error.
    }
    console.error("telegram_agent_cleanup_pending");
  }

  return {
    async start(accountId, address) {
      const challenge = randomUUID();
      const result = await autocommitWrite(pool, "social", "social_telegram_links", `
        INSERT INTO social_telegram_links AS l (bot_id, account_id, address, challenge_hash, expires_at)
        SELECT $3, $1, $2, $4, clock_timestamp() + interval '5 minutes'
        WHERE ${telegramWalletMemberSql("$1", "$2")}
        ON CONFLICT (bot_id, account_id) DO UPDATE
          SET address = excluded.address, challenge_hash = excluded.challenge_hash,
              expires_at = excluded.expires_at, telegram_id = NULL, code_hash = NULL
          WHERE l.grant_id IS NULL`, [accountId, address, botId, hash(challenge)]);
      if (!result.rowCount) throw new SocialRouteError("invalid_request");
      return challenge;
    },

    async issueCode(challenge, telegramId) {
      const code = randomBytes(8).toString("hex");
      try {
        return await withTransaction(pool, async (tx) => {
          const social = tx.forModule("social");
          // Do not wait for periodic cleanup to release this caller's previous
          // reservation. Active links have no expiry and cannot be displaced.
          await social.write("social_telegram_links", `
            DELETE FROM social_telegram_links
            WHERE bot_id = $1 AND telegram_id = $2 AND expires_at <= statement_timestamp()`, [botId, telegramId]);
          const result = await social.write("social_telegram_links", `
            UPDATE social_telegram_links AS l SET telegram_id = $3, code_hash = $4
            WHERE l.bot_id = $1 AND l.challenge_hash = $2 AND l.telegram_id IS NULL
              AND l.expires_at > clock_timestamp() AND ${MEMBER}`,
            [botId, hash(challenge), telegramId, hash(`${challenge}:${code}`)]);
          return result.rowCount === 1 ? code : null;
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === "23505" && error.constraint === "social_telegram_sender") return null;
        throw error;
      }
    },

    async confirm(accountId, address, challenge, code) {
      if (!/^[0-9a-f]{16}$/.test(code)) return false;
      const result = await autocommitWrite(pool, "social", "social_telegram_links", `
        UPDATE social_telegram_links AS l
        SET grant_id = gen_random_uuid(), linked_at = clock_timestamp(), expires_at = NULL, code_hash = NULL
        WHERE l.bot_id = $1 AND l.account_id = $2 AND l.address = $3
          AND l.challenge_hash = $4 AND l.telegram_id IS NOT NULL AND l.code_hash = $5
          AND l.expires_at > clock_timestamp() AND ${MEMBER}`,
        [botId, accountId, address, hash(challenge), hash(`${challenge}:${code}`)]);
      return result.rowCount === 1;
    },

    // Web revocation must still be possible if the wallet ceases to belong to the account.
    async byAccount(accountId) {
      const result = await autocommitRead<TelegramLink>(pool, "social", `
        SELECT ${LINK} FROM social_telegram_links AS l
        WHERE l.bot_id = $1 AND l.account_id = $2 AND l.grant_id IS NOT NULL`, [botId, accountId]);
      return result.rows[0] ?? null;
    },

    async bySender(telegramId) {
      const result = await autocommitRead<TelegramLink>(pool, "social", `
        SELECT ${LINK} FROM social_telegram_links AS l
        WHERE l.bot_id = $1 AND l.telegram_id = $2 AND l.grant_id IS NOT NULL AND ${MEMBER}`,
        [botId, telegramId]);
      return result.rows[0] ?? null;
    },

    // A disconnected wallet must never make the bot's own disconnect command
    // unusable. This projection intentionally cannot be used to read a balance.
    async bySenderForRevocation(telegramId) {
      const result = await autocommitRead<RevocableGrant>(pool, "social", `
        SELECT ${GRANT} FROM social_telegram_links AS l
        WHERE l.bot_id = $1 AND l.telegram_id = $2 AND l.grant_id IS NOT NULL`, [botId, telegramId]);
      return result.rows[0] ?? null;
    },

    // If confirmation wins the row lock, the matching challenge still identifies
    // precisely that grant. A subsequent start or relink uses a fresh hash.
    async cancelPending(accountId, challenge) {
      const result = await autocommitWrite<"social", { grant_id: string | null }>(pool, "social", "social_telegram_links", `
        DELETE FROM social_telegram_links
        WHERE bot_id = $1 AND account_id = $2 AND challenge_hash = $3 RETURNING grant_id`, [botId, accountId, hash(challenge)]);
      if (result.rows[0]?.grant_id) await clear(result.rows[0].grant_id);
      return result.rowCount === 1;
    },

    async revoke(grantId) {
      const result = await autocommitWrite(pool, "social", "social_telegram_links",
        "DELETE FROM social_telegram_links WHERE bot_id = $1 AND grant_id = $2", [botId, grantId]);
      if (result.rowCount) await clear(grantId);
      return result.rowCount === 1;
    },

    async claim(updateId) {
      if (!Number.isSafeInteger(updateId) || updateId < 0) return false;
      const result = await autocommitWrite(pool, "social", "social_telegram_updates", `
        INSERT INTO social_telegram_updates (bot_id, update_id) VALUES ($1, $2)
        ON CONFLICT DO NOTHING`, [botId, updateId]);
      return result.rowCount === 1;
    },

    async retryRevocations(limit) {
      if (!agent) return;
      // Lease before contacting the Worker. A crashed poller leaves no open
      // transaction, and no retry can target a later grant for the same user.
      const due = await autocommitWrite<"social", { grant_id: string }>(pool, "social", "social_telegram_revocations", `
        UPDATE social_telegram_revocations SET retry_at = statement_timestamp() + interval '1 minute'
        WHERE bot_id = $1 AND grant_id IN (
          SELECT grant_id FROM social_telegram_revocations
          WHERE bot_id = $1 AND retry_at <= statement_timestamp()
          ORDER BY retry_at, grant_id LIMIT $2 FOR UPDATE SKIP LOCKED
        ) RETURNING grant_id`, [botId, limit]);
      await Promise.all(due.rows.map(({ grant_id }) => clear(grant_id)));
    },

    // Poller maintenance runs even without incoming commands. The outer
    // predicates protect a fresh replacement made while a DELETE waited.
    async cleanup() {
      await autocommitWrite(pool, "social", "social_telegram_links", `
        DELETE FROM social_telegram_links
        WHERE bot_id = $1 AND expires_at <= statement_timestamp() AND account_id IN (
          SELECT account_id FROM social_telegram_links
          WHERE bot_id = $1 AND expires_at <= statement_timestamp()
          ORDER BY expires_at LIMIT 512
        )`, [botId]);
      // Keep idempotency receipts beyond Telegram's 24-hour delivery window.
      await autocommitWrite(pool, "social", "social_telegram_updates", `
        DELETE FROM social_telegram_updates
        WHERE bot_id = $1 AND received_at < statement_timestamp() - interval '48 hours' AND update_id IN (
          SELECT update_id FROM social_telegram_updates
          WHERE bot_id = $1 AND received_at < statement_timestamp() - interval '48 hours'
          ORDER BY received_at LIMIT 4096
        )`, [botId]);
    },
  };
}
